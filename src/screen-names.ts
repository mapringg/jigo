import path from "node:path";

import { pascal } from "./places.ts";
import { isPassedOn, QUERY } from "./reexports.ts";
import type { Node, Report, Source, Visitor } from "./repairs.ts";
import { child, list, text } from "./repairs.ts";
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
      const name = text(child(found, "local"), "name");
      names.set(name, wanted);
      if (name !== wanted) {
        report(found, `Name it ${wanted}: import { ${part} as ${wanted} }.`);
      }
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

const libraryNames = (report: Report, app: string): Visitor => ({
  "ImportDeclaration[source.value='#/lib/query.ts']": (node) => {
    const moved = list(node, "specifiers")
      .map((item) => nameOf(item))
      .filter((name) => isPassedOn(app, name));
    if (moved.length > 0) {
      report(
        node,
        `Import ${moved.join(", ")} from "${QUERY}", where it comes from. The start of the app must still import #/lib/query.ts, which sets React Query up.`,
      );
    }
  },
});

const PASSED_ON = `:matches(ExportNamedDeclaration, ExportAllDeclaration)[source.value='${QUERY}']`;

const KEEP_THE_TEST =
  "Code that also runs on the server must keep its test for a browser.";

function globalThisFor(report: Report, node: Node) {
  const { parent } = node;
  const name = text(node, "name");
  const isOfBrowser =
    parent?.type === "MemberExpression" &&
    parent.object === node &&
    parent.computed !== true &&
    WINDOW_NAMES.has(text(child(parent, "property"), "name"));
  if (name === "window" && isOfBrowser) {
    report(node, `Write globalThis instead of window. ${KEEP_THE_TEST}`);
  } else if (EASY_TO_CONFUSE.has(name)) {
    report(
      node,
      `Write globalThis.${name}, so nobody takes it for our own variable. ${KEEP_THE_TEST}`,
    );
  }
}

const AN_ERROR = /(?:Error|Exception)$/u;

function errorName(source: Source, report: Report, node: Node) {
  let body: Node | undefined = node;
  while (body && body.type !== "ClassBody") {
    body = body.parent;
  }
  const parent = child(body?.parent, "superClass");
  const isText = typeof child(node, "right")?.value === "string";
  if (isText && parent && AN_ERROR.test(source.getText(parent))) {
    report(
      node,
      'Write public override name = "X"; as the first line of the class.',
    );
  }
}

export const nameHabits = (
  source: Source,
  report: Report,
  app: string,
): Visitor => ({
  Program: () => {
    for (const { identifier } of source.scopeManager.globalScope?.through ??
      []) {
      globalThisFor(report, identifier);
    }
  },
  ...primitives(source, report),
  ...libraryNames(report, app),
  [PASSED_ON]: (node) =>
    report(
      node,
      `Delete this line when the files that use it import these names from "${QUERY}".`,
    ),
  "MethodDefinition[kind='constructor'] > FunctionExpression > BlockStatement > ExpressionStatement > AssignmentExpression[operator='='][left.object.type='ThisExpression'][left.property.name='name']":
    (node) => errorName(source, report, node),
});
