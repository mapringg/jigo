import path from "node:path";

import { pascal } from "../file/places.ts";
import type { Node, Report, Source, Visitor } from "../helpers/repairs.ts";
import { child, list, text } from "../helpers/repairs.ts";
import { WINDOW_NAMES } from "./window-names.ts";

const EASY_TO_CONFUSE = new Set(
  "blur close closed event external focus frames history length location open opener origin parent print screen scroll scrollBy scrollTo scrollX scrollY self status stop top".split(
    " ",
  ),
);

const primitives = (report: Report): Visitor => ({
  "ImportDeclaration[source.value=/^@base-ui\\/react\\//]": (node) => {
    const part = pascal(path.basename(text(child(node, "source"), "value")));
    const found = list(node, "specifiers").find(
      (item) => text(child(item, "imported"), "name") === part,
    );
    const wanted = `${part}Primitive`;
    if (found && text(child(found, "local"), "name") !== wanted) {
      report(found, `Name it ${wanted}: import { ${part} as ${wanted} }.`);
    }
  },
  "Program:has(> ImportDeclaration[source.value=/^@base-ui\\/react/]):not(:has(ImportDeclaration[source.value!=/^@base-ui\\/react/] > .specifiers[local.name=/Primitive$/])) TSTypeReference[typeName.name=/^ComponentProps(WithRef|WithoutRef)?$/] > TSTypeParameterInstantiation > TSTypeQuery:matches([exprName.name=/Primitive$/], [exprName.left.name=/Primitive$/], [exprName.left.left.name=/Primitive$/])":
    (node) =>
      report(
        node,
        "Write the type that Base UI gives, such as DialogPrimitive.Popup.Props. Its ref can have another type, so run the type check afterwards.",
      ),
});

const QUERY = "@tanstack/react-query";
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

export const nameHabits = (source: Source, report: Report): Visitor => ({
  Program: () => {
    for (const { identifier } of source.scopeManager.globalScope?.through ??
      []) {
      globalThisFor(report, identifier);
    }
  },
  ...primitives(report),
  [PASSED_ON]: (node) =>
    report(
      node,
      `Delete this line when the files that use it import these names from "${QUERY}".`,
    ),
});
