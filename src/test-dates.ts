import { readFileSync, statSync } from "node:fs";
import path from "node:path";

import { parseSync } from "oxc-parser";

import type { Node } from "./repairs.ts";
import { child, isNode, list, text } from "./repairs.ts";
import type { Source } from "./syntax.ts";
import { childrenOf } from "./syntax.ts";

type Keys = Source["visitorKeys"];
type File = { path: string; program: Node; keys: Keys };
type Parsed = Map<string, Node>;
type Part = { node: Node; file: File; around: Node[] };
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

function fileAt(from: string, { path: here, keys }: File, parsed: Parsed) {
  const target = from.startsWith("#/")
    ? path.join(APP.exec(here)?.[0] ?? "", "src", from.slice(2))
    : path.join(path.dirname(here), from);
  const program =
    parsed.get(target) ??
    (/^(?:#\/|\.)/u.test(from) ? parsedFile(target) : undefined);
  if (!program) {
    return undefined;
  }
  parsed.set(target, program);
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

function importOf(name: string, file: File, parsed: Parsed) {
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
    taken && fileAt(text(child(statement, "source"), "value"), file, parsed);
  return next && { name: text(child(taken, "imported"), "name"), file: next };
}

function helperNamed(
  name: string,
  { file, around }: Part,
  parsed: Parsed,
): Helper | undefined {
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
  const taken = importOf(name, file, parsed);
  return (
    taken &&
    helperNamed(
      taken.name,
      { node: taken.file.program, file: taken.file, around: [] },
      parsed,
    )
  );
}

function partsOf({ run, file, around }: Helper, given: number): Part[] {
  const params = list(run, "params").filter(
    ({ type }, index) => type !== "AssignmentPattern" || index >= given,
  );
  const body = child(run, "body");
  return [...params, ...(body ? [body] : [])].map((node) => ({
    node,
    file,
    around: [run, ...around],
  }));
}

function callsOf(node: Node) {
  const callee = bare(child(node, "callee"));
  const given = list(node, "arguments");
  const isSpread = given.some(({ type }) => type === "SpreadElement");
  const name = text(callee, "name") || text(child(callee, "property"), "name");
  const callbacks = RUNS_AT_ONCE.test(name) ? given : [];
  return [
    { run: callee, count: isSpread ? Infinity : given.length },
    ...callbacks.map((each) => ({ run: bare(each), count: Infinity })),
  ];
}

function look(part: Part, parsed: Parsed): Found {
  const { node, file, around } = part;
  if (isFunction(node) || node.type === "ClassBody") {
    return { dates: [], helpers: [] };
  }
  if (readsDate(node)) {
    return { dates: [node], helpers: [] };
  }
  const calls = node.type === "CallExpression" ? callsOf(node) : [];
  const inline = calls.flatMap(({ run, count }) =>
    run && isFunction(run) ? partsOf({ run, file, around }, count) : [],
  );
  const helpers = calls.flatMap(({ run, count }) => {
    const helper =
      run?.type === "Identifier"
        ? helperNamed(text(run, "name"), part, parsed)
        : undefined;
    return helper ? [{ call: node, parts: partsOf(helper, count) }] : [];
  });
  const inside = childrenOf(node, file.keys).map((each) => ({
    node: each,
    file,
    around,
  }));
  const found = [...inline, ...inside].map((each) => look(each, parsed));
  return {
    dates: found.flatMap(({ dates }) => dates),
    helpers: [...helpers, ...found.flatMap((each) => each.helpers)],
  };
}

function reachesDate(parts: Part[], parsed: Parsed) {
  const left = new Map(parts.map((part) => [part.node, part]));
  for (const part of left.values()) {
    const { dates, helpers } = look(part, parsed);
    if (dates.length > 0) {
      return true;
    }
    for (const next of helpers.flatMap((helper) => helper.parts)) {
      if (!left.has(next.node)) {
        left.set(next.node, next);
      }
    }
  }
  return false;
}

export function readsWhileLoading(file: File) {
  const parsed: Parsed = new Map();
  const top = look({ node: file.program, file, around: [] }, parsed);
  return new Set([
    ...top.dates,
    ...top.helpers
      .filter(({ parts }) => reachesDate(parts, parsed))
      .map(({ call }) => call),
  ]);
}
