import { readFileSync, statSync } from "node:fs";
import path from "node:path";

import { parseSync } from "oxc-parser";

import type { Node } from "../helpers/repairs.ts";
import { child, isNode, list, text } from "../helpers/repairs.ts";
import type { Source } from "../helpers/syntax.ts";
import { childrenOf } from "../helpers/syntax.ts";

type File = { path: string; program: Node; keys: Source["visitorKeys"] };

const RUNS_AT_ONCE =
  /^(?:beforeAll|every|filter|find|flatMap|forEach|from|map|reduce|some|sort|then|toSorted)$/u;
const APP = /^.*\/apps\/[^/]+(?=\/)/u;
const DEEPEST = 5;
const OF_TESTS = /\.(?:test|fixture)\.ts$/u;

const nameOf = (call: Node) => {
  const callee = child(call, "callee");
  return text(callee, "name") || text(child(callee, "property"), "name");
};

export function readsDate(node: Node) {
  const isDate = text(child(node, "callee"), "name") === "Date";
  if (node.type === "NewExpression") {
    return isDate && list(node, "arguments").length === 0;
  }
  return (
    node.type === "CallExpression" &&
    (isDate ||
      (text(child(node, "callee", "object"), "name") === "Date" &&
        nameOf(node) === "now"))
  );
}

const waits = (node: Node, around: Node) =>
  /Function/u.test(node.type)
    ? !RUNS_AT_ONCE.test(nameOf(around))
    : node.type === "PropertyDefinition" && node.static !== true;

const runIn = (node: Node, keys: File["keys"]): Node[] =>
  childrenOf(node, keys).flatMap((each) =>
    waits(each, node) ? [] : [each, ...runIn(each, keys)],
  );

function fileAt(from: string, { path: here, keys }: File): File | undefined {
  const target = from.startsWith("#/")
    ? path.join(APP.exec(here)?.[0] ?? "", "src", from.slice(2))
    : path.join(path.dirname(here), from);
  if (
    !/^(?:#\/|\.)/u.test(from) ||
    statSync(target, { throwIfNoEntry: false })?.isFile() !== true
  ) {
    return undefined;
  }
  const program: unknown = parseSync(
    target,
    readFileSync(target, "utf8"),
  ).program;
  return isNode(program) ? { path: target, program, keys } : undefined;
}

type Found = { run: Node; file: File };

function helperOf(name: string, file: File, depth = 0): Found | undefined {
  const statements = list(file.program, "body");
  const here = statements
    .map((each) => child(each, "declaration") ?? each)
    .flatMap((each) => [each, ...list(each, "declarations")])
    .find((each) => text(child(each, "id"), "name") === name);
  if (here) {
    const run = child(here, "init") ?? here;
    return /Function/u.test(run.type) ? { run, file } : undefined;
  }
  const isTaken = (item: Node) => text(child(item, "local"), "name") === name;
  const from = statements.find((each) =>
    list(each, "specifiers").some((item) => isTaken(item)),
  );
  const taken = list(from, "specifiers").find((item) => isTaken(item));
  const imported = text(child(taken, "imported"), "name");
  const next =
    imported !== "" && OF_TESTS.test(file.path)
      ? fileAt(text(child(from, "source"), "value"), file)
      : undefined;
  return next && depth < DEEPEST
    ? helperOf(imported, next, depth + 1)
    : undefined;
}

function isEarly(node: Node, file: File, depth = 0): boolean {
  if (readsDate(node)) {
    return true;
  }
  const name = text(child(node, "callee"), "name");
  const isHelper =
    node.type === "CallExpression" &&
    list(node, "arguments").length === 0 &&
    name !== "";
  const found = isHelper ? helperOf(name, file) : undefined;
  return (
    found !== undefined &&
    depth < DEEPEST &&
    runIn(found.run, file.keys).some((each) =>
      isEarly(each, found.file, depth + 1),
    )
  );
}

export const readsWhileLoading = (file: File) =>
  new Set(runIn(file.program, file.keys).filter((each) => isEarly(each, file)));
