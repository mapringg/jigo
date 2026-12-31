import { readFileSync, statSync } from "node:fs";
import path from "node:path";

import { parseSync } from "oxc-parser";

import type { Node } from "./repairs.ts";
import { child, isNode, list, text } from "./repairs.ts";
import type { Source } from "./syntax.ts";
import { childrenOf } from "./syntax.ts";

type Keys = Source["visitorKeys"];
type File = { path: string; program: Node; keys: Keys };
type Seen = {
  programs: Map<string, Node>;
  parts: Map<Node, Map<string, Found>>;
};
type Part = { node: Node; file: File; around: Node[]; given: Set<string> };
type Helper = { run: Node; file: File; around: Node[] };
type Found = { dates: Node[]; helpers: { call: Node; parts: Part[] }[] };

const RUNS_AT_ONCE =
  /^(?:beforeAll|every|filter|find|findIndex|findLast|flatMap|forEach|from|hoisted|map|reduce|some|sort|toSorted)$/u;
const AROUND =
  /^(?:ParenthesizedExpression|TS(?:As|NonNull|Satisfies)Expression)$/u;

const APP = /^.*\/apps\/[^/]+(?=\/)/u;
const OF_TESTS = /\.(?:test|fixture)\.ts$/u;

const isFunction = (node: Node | undefined) =>
  /^(?:Arrow)?Function(?:Declaration|Expression)$/u.test(node?.type ?? "");

const bare = (node: Node | undefined): Node | undefined =>
  AROUND.test(node?.type ?? "") ? bare(child(node, "expression")) : node;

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

const declaredIn = (statements: Node[], name: string) =>
  statements
    .map((statement) => child(statement, "declaration") ?? statement)
    .flatMap((each) => [each, ...list(each, "declarations")])
    .find((each) => text(child(each, "id"), "name") === name);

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

const keyOf = (property: Node) =>
  text(child(property, "key"), "name") || text(child(property, "key"), "value");

function missingDefaults(pattern: Node | undefined, given: Node | undefined) {
  const keys = list(given, "properties");
  if (
    pattern?.type !== "ObjectPattern" ||
    given?.type !== "ObjectExpression" ||
    keys.some(({ type }) => type === "SpreadElement")
  ) {
    return [];
  }
  const names = new Set(keys.map((each) => keyOf(each)));
  return list(pattern, "properties").filter((each) => !names.has(keyOf(each)));
}

function namesGiven(pattern: Node | undefined, given: Node | undefined) {
  if (pattern?.type === "Identifier") {
    return [text(pattern, "name")];
  }
  const names = new Set(list(given, "properties").map((each) => keyOf(each)));
  return list(pattern, "properties")
    .filter((each) => names.has(keyOf(each)))
    .map((each) => {
      const value = child(each, "value");
      return text(child(value, "left") ?? value, "name");
    });
}

function partsOf(
  { run, file, around }: Helper,
  args: Node[] | undefined,
  outer = new Set<string>(),
): Part[] {
  const params = list(run, "params").map((param, index) => {
    const pattern =
      param.type === "AssignmentPattern" ? child(param, "left") : param;
    const arg = bare(args?.[index]);
    return args !== undefined && arg === undefined
      ? { look: [param], names: [] }
      : {
          look: missingDefaults(pattern, arg),
          names: namesGiven(pattern, arg),
        };
  });
  const own = new Set(
    list(run, "params").flatMap((each) => namesIn(each, file.keys)),
  );
  const given = outer
    .difference(own)
    .union(
      new Set(args === undefined ? [] : params.flatMap(({ names }) => names)),
    );
  const body = child(run, "body");
  return [...params.flatMap((each) => each.look), ...(body ? [body] : [])].map(
    (node) => ({ node, file, around: [run, ...around], given }),
  );
}

function callsOf(node: Node) {
  const callee = bare(child(node, "callee"));
  const given = list(node, "arguments");
  const name = text(callee, "name") || text(child(callee, "property"), "name");
  if (node.type === "NewExpression") {
    return name === "Promise"
      ? given.map((each) => ({ run: bare(each), args: undefined }))
      : [];
  }
  if (node.type !== "CallExpression") {
    return [];
  }
  const isSpread = given.some(({ type }) => type === "SpreadElement");
  const callbacks = RUNS_AT_ONCE.test(name) ? given : [];
  return [
    { run: callee, args: isSpread ? undefined : given },
    ...callbacks.map((each) => ({ run: bare(each), args: undefined })),
  ];
}

const isNothing = (node: Node | undefined) =>
  text(node, "name") === "undefined" || text(node, "raw") === "null";

function isTrue(
  test: Node | undefined,
  given: Set<string>,
): boolean | undefined {
  if (test?.type === "UnaryExpression" && test.operator === "!") {
    const inner = isTrue(child(test, "argument"), given);
    return inner === undefined ? undefined : !inner;
  }
  if (test?.type === "BinaryExpression") {
    const isGiven =
      given.has(text(child(test, "left"), "name")) &&
      isNothing(child(test, "right"));
    return isGiven ? /^!==?$/u.test(text(test, "operator")) : undefined;
  }
  return given.has(text(test, "name")) ? true : undefined;
}

const endsHere = (node: Node | undefined) =>
  [node, ...list(node, "body")].some(
    (each) => each?.type === "ReturnStatement",
  );

function runIn(node: Node, { file, given }: Part) {
  if (node.type === "ClassBody") {
    return list(node, "body").filter(
      (each) => each.type === "StaticBlock" || each.static === true,
    );
  }
  if (
    node.type === "LogicalExpression" &&
    /^(?:\?\?|\|\|)$/u.test(text(node, "operator")) &&
    given.has(text(child(node, "left"), "name"))
  ) {
    return [];
  }
  if (/^(?:If|Conditional)/u.test(node.type)) {
    const known = isTrue(child(node, "test"), given);
    const branch = child(node, known === true ? "consequent" : "alternate");
    if (known !== undefined) {
      return branch ? [branch] : [];
    }
  }
  if (node.type === "BlockStatement") {
    const all = list(node, "body");
    const last = all.findIndex((each) => {
      const known =
        each.type === "IfStatement"
          ? isTrue(child(each, "test"), given)
          : undefined;
      return (
        known !== undefined &&
        endsHere(child(each, known ? "consequent" : "alternate"))
      );
    });
    return last === -1 ? all : all.slice(0, last + 1);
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
  const calls = callsOf(node);
  const inline = calls.flatMap(({ run, args }) =>
    run && isFunction(run) ? partsOf({ run, file, around }, args, given) : [],
  );
  const helpers = calls.flatMap(({ run, args }) => {
    const name = run?.type === "Identifier" ? text(run, "name") : "";
    const helper =
      name === "" ? undefined : helperNamed({ name, file, around }, seen);
    return helper ? [{ call: node, parts: partsOf(helper, args) }] : [];
  });
  const inside = runIn(node, part).map((each) => ({ ...part, node: each }));
  const found = [...inline, ...inside].map((each) => look(each, seen));
  return {
    dates: found.flatMap(({ dates }) => dates),
    helpers: [...helpers, ...found.flatMap((each) => each.helpers)],
  };
}

const formOf = ({ given }: Part) => [...given].toSorted().join(" ");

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
  const given = new Set<string>();
  const top = look({ node: file.program, file, around: [], given }, seen);
  return new Set([
    ...top.dates,
    ...top.helpers
      .filter(({ parts }) => reachesDate(parts, seen))
      .map(({ call }) => call),
  ]);
}
