import path from "node:path";

import { pascal } from "./places.ts";
import { isPassedOn, QUERY } from "./reexports.ts";
import type { Edit, Node, Range, Report, Source, Visitor } from "./repairs.ts";
import {
  addImport,
  child,
  isTaken,
  list,
  programOf,
  rename,
  text,
} from "./repairs.ts";
import { WINDOW_NAMES } from "./window-names.ts";

const EASY_TO_CONFUSE = new Set(
  "blur close closed event external focus frames history length location open opener origin parent print screen scroll scrollBy scrollTo scrollX scrollY self status stop top".split(
    " ",
  ),
);

function propsOf(
  source: Source,
  reference: Node | undefined,
  names: Map<string, string>,
) {
  const [query] = list(child(reference, "typeArguments"), "params");
  const [root = "", ...rest] =
    query?.type === "TSTypeQuery"
      ? source
          .getText(query)
          .replace(/^typeof\s+/u, "")
          .split(".")
      : [];
  const wanted = names.get(root);
  return wanted === undefined
    ? undefined
    : [wanted, ...rest, "Props"].join(".");
}

function writeProps(
  source: Source,
  report: Report,
  { node, names }: { node: Node; names: Map<string, string> },
) {
  const [variable] = source.getDeclaredVariables(node);
  for (const { identifier } of variable?.references ?? []) {
    const type = propsOf(source, identifier.parent, names);
    if (type !== undefined) {
      report(
        identifier,
        `Write ${type}. Its ref can have another type, so run the type check afterwards.`,
      );
    }
  }
}

function primitives(source: Source, report: Report): Visitor {
  const names = new Map<string, string>();
  const imported: Node[] = [];
  return {
    "ImportDeclaration[source.value=/^@base-ui\\/react\\//]": (node) => {
      const part = pascal(path.basename(text(child(node, "source"), "value")));
      const found = list(node, "specifiers").find(
        (item) => text(child(item, "imported"), "name") === part,
      );
      if (!found) {
        return;
      }
      const wanted = `${part}Primitive`;
      names.set(text(child(found, "local"), "name"), wanted);
      if (text(child(found, "local"), "name") === wanted) {
        return;
      }
      const [variable] = source.getDeclaredVariables(found);
      report(
        found,
        `Name it ${wanted}: import { ${part} as ${wanted} }.`,
        variable && !isTaken(source, wanted)
          ? [[found.range, `${part} as ${wanted}`], ...rename(variable, wanted)]
          : [],
      );
    },
    "ImportDeclaration[source.value='react'] > ImportSpecifier[imported.name=/^ComponentProps(WithRef|WithoutRef)?$/]":
      (node) => imported.push(node),
    "Program:exit": () => {
      for (const node of imported) {
        writeProps(source, report, { node, names });
      }
    },
  };
}

const nameOf = (item: Node) => text(child(item, "imported"), "name");

function libraryNames(source: Source, report: Report, app: string): Visitor {
  return {
    "ImportDeclaration[source.value='#/lib/query.ts']": (node) => {
      const all = list(node, "specifiers");
      const moved = all.filter((item) => isPassedOn(app, nameOf(item)));
      if (moved.length === 0) {
        return;
      }
      const kind = node.importKind === "type" ? "type" : "value";
      const kept = all
        .filter((item) => !moved.includes(item))
        .map((item) => source.getText(item));
      const [start, end] = node.range;
      const rest: Edit =
        kept.length > 0
          ? [
              [start, end],
              `import ${kind === "type" ? "type " : ""}{ ${kept.join(", ")} } from "#/lib/query.ts";`,
            ]
          : [[start, end + 1], ""];
      report(
        node,
        `Import ${moved.map((item) => nameOf(item)).join(", ")} from "${QUERY}", where it comes from.`,
        all.every(({ type }) => type === "ImportSpecifier")
          ? [
              ...addImport(programOf(node), {
                from: QUERY,
                names: moved.map((item) => source.getText(item)),
                kind,
              }),
              rest,
            ]
          : [],
      );
    },
  };
}

const PASSED_ON = `:matches(ExportNamedDeclaration, ExportAllDeclaration)[source.value='${QUERY}']`;

function globalThisFor(report: Report, node: Node, isScreen: boolean) {
  const { parent, range } = node;
  const name = text(node, "name");
  const [start] = range;
  const place: Range = [start, start + name.length];
  const isObject =
    parent?.type === "MemberExpression" && parent.object === node;
  if (name === "window" && isObject) {
    const isOurs =
      parent.computed === true ||
      !WINDOW_NAMES.has(text(child(parent, "property"), "name"));
    if (isOurs) {
      return;
    }
    const isWritten =
      parent.parent?.type === "AssignmentExpression" &&
      parent.parent.left === parent;
    report(
      node,
      "Write globalThis instead of window.",
      isWritten ? [] : [[place, "globalThis"]],
    );
  } else if (EASY_TO_CONFUSE.has(name)) {
    const full = `globalThis.${name}`;
    const isShort = parent?.shorthand === true;
    const isRefused =
      isScreen &&
      name === "location" &&
      text(child(parent, "property"), "name") === "search";
    report(
      node,
      `Write ${full}, so nobody takes it for our own variable.`,
      isRefused ? [] : [[place, isShort ? `${name}: ${full}` : full]],
    );
  }
}

const AN_ERROR = /(?:Error|Exception)$/u;

function isAfterSuper(statement: Node | undefined) {
  const block = statement?.parent;
  const steps = list(block, "body");
  const before = statement && steps[steps.indexOf(statement) - 1];
  return (
    block?.parent?.parent?.type === "MethodDefinition" &&
    child(before, "expression", "callee")?.type === "Super"
  );
}

function errorName(source: Source, report: Report, node: Node) {
  let body: Node | undefined = node;
  while (body && body.type !== "ClassBody") {
    body = body.parent;
  }
  const parent = child(body?.parent, "superClass");
  if (!body || !AN_ERROR.test(parent ? source.getText(parent) : "")) {
    return;
  }
  const value = child(node, "right");
  const statement = node.parent;
  const isOnlyUse = source.getText(body).split("this.name").length === 2;
  const hasField = list(body, "body").some(
    (item) => text(child(item, "key"), "name") === "name",
  );
  const isSame =
    typeof value?.value === "string" &&
    isOnlyUse &&
    !hasField &&
    isAfterSuper(statement);
  const start = body.range[0] + 1;
  report(
    node,
    'Write public override name = "X"; as the first line of the class.',
    isSame && statement
      ? [
          [
            [start, start],
            `\n  public override name = ${source.getText(value)};\n`,
          ],
          [statement.range, ""],
        ]
      : [],
  );
}

export const nameHabits = (
  source: Source,
  report: Report,
  { app, isScreen }: { app: string; isScreen: boolean },
): Visitor => ({
  Program: () => {
    for (const { identifier } of source.scopeManager.globalScope?.through ??
      []) {
      globalThisFor(report, identifier, isScreen);
    }
  },
  ...primitives(source, report),
  ...libraryNames(source, report, app),
  [PASSED_ON]: (node) =>
    report(
      node,
      `Delete this line after jigo fix has changed the files that use it. They import these names from "${QUERY}".`,
    ),
  "MethodDefinition[kind='constructor'] AssignmentExpression[left.object.type='ThisExpression'][left.property.name='name']":
    (node) => errorName(source, report, node),
});
