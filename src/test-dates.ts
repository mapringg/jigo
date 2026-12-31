import { readFileSync, statSync } from "node:fs";
import path from "node:path";

import { parseSync } from "oxc-parser";

import type { Node } from "./repairs.ts";
import { child, isNode, list, text } from "./repairs.ts";
import type { Source } from "./syntax.ts";
import { childrenOf } from "./syntax.ts";
import type { Given, Known } from "./test-given.ts";
import {
  argumentOf,
  bare,
  bind,
  isLeftKept,
  isTrue,
  valueOf,
} from "./test-given.ts";

type Keys = Source["visitorKeys"];
type File = { path: string; program: Node; keys: Keys };
type Seen = {
  programs: Map<string, Node>;
  parts: Map<Node, Map<string, Found>>;
};
type Part = { node: Node; file: File; around: Node[]; given: Given };
type Helper = { run: Node; file: File; around: Node[] };
type Found = { dates: Node[]; helpers: { call: Node; parts: Part[] }[] };

const RUNS_AT_ONCE =
  /^(?:beforeAll|every|filter|find|findIndex|findLast|flatMap|forEach|from|hoisted|map|reduce|some|sort|then|toSorted)$/u;
const APP = /^.*\/apps\/[^/]+(?=\/)/u;
const OF_TESTS = /\.(?:test|fixture)\.ts$/u;

const isFunction = (node: Node | undefined) =>
  /^(?:Arrow)?Function(?:Declaration|Expression)$/u.test(node?.type ?? "");

export function readsDate(node: Node) {
  const callee = child(node, "callee");
  const isDate = text(callee, "name") === "Date";
  if (node.type === "NewExpression") {
    return isDate && list(node, "arguments").length === 0;
  }
  return (
    node.type === "CallExpression" &&
    (isDate ||
      (text(child(callee, "object"), "name") === "Date" &&
        text(child(callee, "property"), "name") === "now"))
  );
}

function parsedFile(target: string) {
  if (statSync(target, { throwIfNoEntry: false })?.isFile() !== true) {
    return undefined;
  }
  const code = readFileSync(target, "utf8");
  const program: unknown = parseSync(target, code).program;
  return isNode(program) ? program : undefined;
}

function fileAt(from: string, { path: here, keys }: File, seen: Seen) {
  const target = from.startsWith("#/")
    ? path.join(APP.exec(here)?.[0] ?? "", "src", from.slice(2))
    : path.join(path.dirname(here), from);
  const program =
    seen.programs.get(target) ??
    (/^(?:#\/|\.)/u.test(from) ? parsedFile(target) : undefined);
  if (!program) {
    return undefined;
  }
  seen.programs.set(target, program);
  return { path: target, program, keys };
}

const namesIn = (node: Node, keys: Keys): string[] => [
  ...(node.type === "Identifier" ? [text(node, "name")] : []),
  ...childrenOf(node, keys).flatMap((each) => namesIn(each, keys)),
];

const isLoose = ({ type }: Node) => type === "TSDeclareFunction";

const declaredIn = (statements: Node[], name: string) =>
  statements
    .map((statement) => child(statement, "declaration") ?? statement)
    .flatMap((each) => [each, ...list(each, "declarations")])
    .find((each) => !isLoose(each) && text(child(each, "id"), "name") === name);

const functionOf = (declared: Node) =>
  bare(child(declared, "init")) ?? declared;

function importOf(name: string, file: File, seen: Seen) {
  if (!OF_TESTS.test(file.path)) {
    return undefined;
  }
  const isTaken = (each: Node) =>
    each.type === "ImportSpecifier" &&
    text(child(each, "local"), "name") === name;
  const statement = list(file.program, "body").find((each) =>
    list(each, "specifiers").some((item) => isTaken(item)),
  );
  const taken = list(statement, "specifiers").find((each) => isTaken(each));
  const next =
    taken && fileAt(text(child(statement, "source"), "value"), file, seen);
  return next && { name: text(child(taken, "imported"), "name"), file: next };
}

type Named = { name: string; file: File; around: Node[] };

function helperNamed(
  { name, file, around }: Named,
  seen: Seen,
  trail: string[] = [],
): Helper | undefined {
  const here = `${file.path} ${name}`;
  if (trail.includes(here)) {
    return undefined;
  }
  for (const [index, run] of around.entries()) {
    const declared = declaredIn(list(child(run, "body"), "body"), name);
    if (declared) {
      const inner = functionOf(declared);
      return isFunction(inner)
        ? { run: inner, file, around: around.slice(index) }
        : undefined;
    }
    if (
      list(run, "params").some((each) =>
        namesIn(each, file.keys).includes(name),
      )
    ) {
      return undefined;
    }
  }
  const declared = declaredIn(list(file.program, "body"), name);
  if (declared) {
    const run = functionOf(declared);
    return isFunction(run) ? { run, file, around: [] } : undefined;
  }
  const taken = importOf(name, file, seen);
  return taken && helperNamed({ ...taken, around: [] }, seen, [...trail, here]);
}

type Called = { run: Node | undefined; argument: (index: number) => Known };

function partsOf(
  { run, file, around }: Helper,
  argument: Called["argument"],
  outer: Given,
): Part[] {
  const bound = list(run, "params").map((param, index) =>
    bind(param, param.type === "RestElement" ? true : argument(index)),
  );
  const given: Given = new Map([
    ...outer,
    ...bound.flatMap(({ names }) => [...names]),
  ]);
  const body = child(run, "body");
  return [...bound.flatMap((each) => each.look), ...(body ? [body] : [])].map(
    (node) => ({ node, file, around: [run, ...around], given }),
  );
}

function callsOf(node: Node, given: Given): Called[] {
  const callee = bare(child(node, "callee"));
  const all = list(node, "arguments");
  const name = text(callee, "name") || text(child(callee, "property"), "name");
  const callbacks = (argument: Called["argument"]) =>
    all.map((each) => ({ run: bare(each), argument }));
  if (node.type === "NewExpression") {
    return name === "Promise" ? callbacks(() => true) : [];
  }
  if (node.type !== "CallExpression") {
    return [];
  }
  const isSpread = all.some(({ type }) => type === "SpreadElement");
  const isEmpty = name === "from" && all[0]?.type === "ObjectExpression";
  return [
    {
      run: callee,
      argument: (index) =>
        isSpread || (index < all.length && argumentOf(all[index], given)),
    },
    ...(RUNS_AT_ONCE.test(name)
      ? callbacks((index) => !isEmpty || index > 0)
      : []),
  ];
}

const endsHere = (node: Node | undefined) =>
  [node, ...list(node, "body")].some(
    (each) => each?.type === "ReturnStatement",
  );

function branchOf(node: Node, given: Given) {
  const known = isTrue(child(node, "test"), given);
  return known === undefined
    ? undefined
    : { next: child(node, known ? "consequent" : "alternate") };
}

const isChanged = (name: string, node: Node, keys: Keys): boolean =>
  (node.type === "AssignmentExpression" &&
    !/^(?:\?\?|\|\|)=$/u.test(text(node, "operator")) &&
    namesIn(node, keys).includes(name)) ||
  childrenOf(node, keys).some((each) => isChanged(name, each, keys));

function statementsIn(node: Node, part: Part): Part[] {
  const given: Given = new Map(part.given);
  const parts: Part[] = [];
  for (const statement of list(node, "body")) {
    const variables = list(statement, "declarations");
    for (const each of variables) {
      const id = child(each, "id");
      const isFixed =
        statement.kind === "const" ||
        !isChanged(text(id, "name"), node, part.file.keys);
      const known = isFixed ? valueOf(child(each, "init"), given) : undefined;
      const bound = id && bind(id, known ?? true);
      for (const [name, value] of bound?.names ?? []) {
        given.delete(name);
        if (known !== undefined) {
          given.set(name, value);
        }
      }
      const init = child(each, "init");
      const inside =
        known === undefined || !init ? [each] : [init, ...(bound?.look ?? [])];
      parts.push(
        ...inside.map((next) => ({
          ...part,
          node: next,
          given: new Map(given),
        })),
      );
    }
    if (variables.length === 0) {
      parts.push({ ...part, node: statement, given: new Map(given) });
    }
    if (
      statement.type === "ReturnStatement" ||
      (statement.type === "IfStatement" &&
        endsHere(branchOf(statement, given)?.next))
    ) {
      return parts;
    }
  }
  return parts;
}

function isReplaced(property: Node, after: Node[], given: Given) {
  const key =
    text(child(property, "key"), "name") ||
    text(child(property, "key"), "value");
  const isSpread = property.type === "SpreadElement";
  return after.some((each) => {
    const known =
      each.type === "SpreadElement"
        ? valueOf(child(each, "argument"), given)
        : undefined;
    return known instanceof Map
      ? known.has(key) || (isSpread && known.size > 0)
      : known === true;
  });
}

function runIn(node: Node, { file, given }: Part) {
  if (node.type === "ClassBody") {
    return list(node, "body").filter(
      (each) => each.type === "StaticBlock" || each.static === true,
    );
  }
  if (node.type === "ObjectExpression") {
    return list(node, "properties").filter(
      (each, index, all) => !isReplaced(each, all.slice(index + 1), given),
    );
  }
  if (/^(?:\?\?|\|\|)=?$/u.test(text(node, "operator"))) {
    const left = child(node, "left");
    const known = valueOf(left, given);
    return left && known !== undefined && isLeftKept(node, known)
      ? [left]
      : childrenOf(node, file.keys);
  }
  if (/^(?:If|Conditional)/u.test(node.type)) {
    const branch = branchOf(node, given);
    if (branch) {
      return branch.next ? [branch.next] : [];
    }
  }
  return childrenOf(node, file.keys);
}

function look(part: Part, seen: Seen): Found {
  const { node, file, around, given } = part;
  if (isFunction(node)) {
    return { dates: [], helpers: [] };
  }
  if (readsDate(node)) {
    return { dates: [node], helpers: [] };
  }
  const calls = callsOf(node, given);
  const inline = calls.flatMap(({ run, argument }) =>
    run && isFunction(run)
      ? partsOf({ run, file, around }, argument, given)
      : [],
  );
  const helpers = calls.flatMap(({ run, argument }) => {
    const name = run?.type === "Identifier" ? text(run, "name") : "";
    const helper =
      name === "" ? undefined : helperNamed({ name, file, around }, seen);
    const outer: Given = helper && helper.around.length > 0 ? given : new Map();
    return helper
      ? [{ call: node, parts: partsOf(helper, argument, outer) }]
      : [];
  });
  const inside =
    node.type === "BlockStatement"
      ? statementsIn(node, part)
      : runIn(node, part).map((each) => ({ ...part, node: each }));
  const found = [...inline, ...inside].map((each) => look(each, seen));
  return {
    dates: found.flatMap(({ dates }) => dates),
    helpers: [...helpers, ...found.flatMap((each) => each.helpers)],
  };
}

const formOf = ({ given }: Part) =>
  [...given]
    .map(([name, known]) =>
      known instanceof Map
        ? `${name}: ${[...known].map(String).toSorted().join(" ")}`
        : `${name}=${known}`,
    )
    .toSorted()
    .join(", ");

function lookOnce(part: Part, seen: Seen) {
  const forms = seen.parts.get(part.node) ?? new Map<string, Found>();
  const found = forms.get(formOf(part)) ?? look(part, seen);
  seen.parts.set(part.node, forms.set(formOf(part), found));
  return found;
}

function reachesDate(parts: Part[], seen: Seen) {
  const done = new Map<Node, Set<string>>();
  const left = [...parts];
  for (const part of left) {
    const forms = done.get(part.node) ?? new Set();
    if (!forms.has(formOf(part))) {
      done.set(part.node, forms.add(formOf(part)));
      const { dates, helpers } = lookOnce(part, seen);
      if (dates.length > 0) {
        return true;
      }
      left.push(...helpers.flatMap((helper) => helper.parts));
    }
  }
  return false;
}

export function readsWhileLoading(file: File) {
  const seen: Seen = { programs: new Map(), parts: new Map() };
  const given: Given = new Map();
  const top = look({ node: file.program, file, around: [], given }, seen);
  return new Set([
    ...top.dates,
    ...top.helpers
      .filter(({ parts }) => reachesDate(parts, seen))
      .map(({ call }) => call),
  ]);
}
