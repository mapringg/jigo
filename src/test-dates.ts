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
type Helper = { run: Node; file: File };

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

function helperNamed(
  name: string,
  file: File,
  parsed: Parsed,
): Helper | undefined {
  const statements = list(file.program, "body");
  const declared = statements
    .map((statement) => child(statement, "declaration") ?? statement)
    .flatMap((each) => [each, ...list(each, "declarations")])
    .find((each) => text(child(each, "id"), "name") === name);
  const run = declared && (bare(child(declared, "init")) ?? declared);
  if (run !== undefined) {
    return isFunction(run) ? { run, file } : undefined;
  }
  for (const statement of OF_TESTS.test(file.path) ? statements : []) {
    const taken = list(statement, "specifiers").find(
      (each) =>
        each.type === "ImportSpecifier" &&
        text(child(each, "local"), "name") === name,
    );
    if (taken) {
      const from = text(child(statement, "source"), "value");
      const next = fileAt(from, file, parsed);
      return (
        next &&
        helperNamed(text(child(taken, "imported"), "name"), next, parsed)
      );
    }
  }
  return undefined;
}

function partsOf(run: Node, given: number) {
  const params = list(run, "params").filter(
    ({ type }, index) => type !== "AssignmentPattern" || index >= given,
  );
  const body = child(run, "body");
  return body ? [...params, body] : params;
}

function runsOf(node: Node, file: File, parsed: Parsed) {
  if (node.type !== "CallExpression") {
    return [];
  }
  const callee = bare(child(node, "callee"));
  const given = list(node, "arguments");
  const count = given.some(({ type }) => type === "SpreadElement")
    ? Infinity
    : given.length;
  const name = text(callee, "name") || text(child(callee, "property"), "name");
  const callbacks = RUNS_AT_ONCE.test(name) ? given : [];
  return [
    { each: callee, count },
    ...callbacks.map((each) => ({ each: bare(each), count: Infinity })),
  ].flatMap((called) => {
    const { each } = called;
    if (each !== undefined && isFunction(each)) {
      return [{ run: each, file, given: called.count, isHere: true }];
    }
    const helper =
      each?.type === "Identifier"
        ? helperNamed(text(each, "name"), file, parsed)
        : undefined;
    return helper ? [{ ...helper, given: called.count, isHere: false }] : [];
  });
}

type Look = { file: File; parsed: Parsed; trail: Set<Node> };

function readsAtOnce(node: Node, look: Look): Node[] {
  const { file, parsed, trail } = look;
  if (isFunction(node) || node.type === "ClassBody") {
    return [];
  }
  if (readsDate(node)) {
    return [node];
  }
  const run = runsOf(node, file, parsed)
    .filter((each) => !trail.has(each.run))
    .flatMap((each) => {
      const next = {
        file: each.file,
        parsed,
        trail: new Set([...trail, each.run]),
      };
      const found = partsOf(each.run, each.given).flatMap((part) =>
        readsAtOnce(part, next),
      );
      return each.isHere || found.length === 0 ? found : [node];
    });
  const inside = childrenOf(node, file.keys).flatMap((each) =>
    readsAtOnce(each, look),
  );
  return [...run, ...inside];
}

export const readsWhileLoading = (file: File) =>
  new Set(
    readsAtOnce(file.program, { file, parsed: new Map(), trail: new Set() }),
  );
