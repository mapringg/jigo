import { readFileSync, statSync } from "node:fs";
import path from "node:path";

import { parseSync } from "oxc-parser";

import type { Node } from "../helpers/repairs.ts";
import { child, isNode, list, text } from "../helpers/repairs.ts";
import type { Source } from "../helpers/syntax.ts";
import { childrenOf } from "../helpers/syntax.ts";

type File = {
  path: string;
  program: Node;
  keys: Source["visitorKeys"];
  helpers: Map<string, boolean>;
};

const RUNS_AT_ONCE =
  /^(?:beforeAll|every|filter|find|flatMap|forEach|from|map|reduce|some|sort|then|toSorted)$/u;
const APP = /^.*\/apps\/[^/]+(?=\/)/u;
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

function fileAt(from: string, file: File): File | undefined {
  const here = file.path;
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
  return isNode(program) ? { ...file, path: target, program } : undefined;
}

function partsOf(run: Node, keys: File["keys"]) {
  const params = list(run, "params");
  return params.length > 0
    ? params.flatMap((each) => runIn(each, keys))
    : runIn(run, keys);
}

function calledWithNothing(node: Node) {
  const isSuchCall =
    node.type === "CallExpression" && list(node, "arguments").length === 0;
  return isSuchCall ? text(child(node, "callee"), "name") : "";
}

function helperReads(name: string, file: File): boolean {
  if (name === "") {
    return false;
  }
  const key = `${file.path} ${name}`;
  const known = file.helpers.get(key);
  if (known !== undefined) {
    return known;
  }
  file.helpers.set(key, false);
  const statements = list(file.program, "body");
  const here = statements
    .map((each) => child(each, "declaration") ?? each)
    .flatMap((each) => [each, ...list(each, "declarations")])
    .find((each) => text(child(each, "id"), "name") === name);
  const isTaken = (item: Node) => text(child(item, "local"), "name") === name;
  const from = statements.find((each) =>
    list(each, "specifiers").some((item) => isTaken(item)),
  );
  const taken = list(from, "specifiers").find((item) => isTaken(item));
  const imported = text(child(taken, "imported"), "name");
  const next =
    !here && imported !== "" && OF_TESTS.test(file.path)
      ? fileAt(text(child(from, "source"), "value"), file)
      : undefined;
  const run = child(here, "init") ?? here;
  const isEarly = next
    ? helperReads(imported, next)
    : run !== undefined &&
      /Function/u.test(run.type) &&
      partsOf(run, file.keys).some(
        (each) => readsDate(each) || helperReads(calledWithNothing(each), file),
      );
  file.helpers.set(key, isEarly);
  return isEarly;
}

export function readsWhileLoading(given: Omit<File, "helpers">) {
  const { program, keys } = given;
  const file = { ...given, helpers: new Map<string, boolean>() };
  return new Set(
    runIn(program, keys).filter(
      (each) => readsDate(each) || helperReads(calledWithNothing(each), file),
    ),
  );
}
