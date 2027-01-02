import type { Node, Report, Visitor } from "../helpers/repairs.ts";
import { child, list, text } from "../helpers/repairs.ts";

const KEYS_FILE = /^data\/(?<resource>[^/]+)\/keys\.ts$/u;

function listIn(node: Node | undefined) {
  const isConst =
    node?.type === "TSAsExpression" &&
    text(child(node, "typeAnnotation", "typeName"), "name") === "const";
  const inner = isConst ? child(node, "expression") : undefined;
  return inner?.type === "ArrayExpression" ? list(inner, "elements") : [];
}

function startsWithAll(node: Node | undefined) {
  const [first] = listIn(child(node, "body"));
  const from = child(first, "argument");
  return (
    first?.type === "SpreadElement" &&
    (text(from, "name") === "all" ||
      text(child(from, "callee"), "name") !== "" ||
      text(child(from, "callee", "object"), "name") !== "")
  );
}

export function keysHabits(report: Report, file: string): Visitor {
  const resource = KEYS_FILE.exec(file)?.groups?.resource;
  if (resource === undefined) {
    return {};
  }
  const start = `Write const all = ["${resource}"] as const; at the top, so that a refresh of all reaches every read of this folder.`;
  const starts: Node[] = [];
  const helpers = new Set<string>();
  return {
    "Program > VariableDeclaration > VariableDeclarator[init.type='ArrowFunctionExpression']":
      (node) => {
        if (startsWithAll(child(node, "init"))) {
          helpers.add(text(child(node, "id"), "name"));
        }
      },
    "Program > VariableDeclaration > VariableDeclarator[id.name='all']": (
      node,
    ) => {
      starts.push(node);
      const words = listIn(child(node, "init"));
      if (words.length !== 1 || text(words[0], "value") !== resource) {
        report(node, start);
      }
    },
    "ExportNamedDeclaration > VariableDeclaration > VariableDeclarator > ObjectExpression > Property, ExportNamedDeclaration > VariableDeclaration > VariableDeclarator > TSAsExpression > ObjectExpression > Property":
      (node) => {
        const isAll =
          text(child(node, "key"), "name") === "all" &&
          text(child(node, "value"), "name") === "all";
        if (
          !isAll &&
          !helpers.has(text(child(node, "value"), "name")) &&
          !startsWithAll(child(node, "value"))
        ) {
          report(
            node,
            'Write each key as a short arrow function that starts with all, without a block: list: (page: number) => [...all, "list", page] as const. Work a value out inside the list, such as page ?? 1.',
          );
        }
      },
    "Program:exit": (node) => {
      if (starts.length === 0) {
        report(node, start);
      }
    },
  };
}
