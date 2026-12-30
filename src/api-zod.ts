import type { Edit, Node, Report, Source, Visitor } from "./repairs.ts";
import { child, list, text, withoutImport } from "./repairs.ts";

const named = (names: string[]) => names.map((name) => [name, name] as const);

const WRAPPERS = new Map([
  ["_default", "default"],
  ...named(["catch", "keyof", "nonoptional", "nullable", "nullish"]),
  ...named(["optional", "pipe", "prefault", "readonly"]),
]);

const CHECKS = new Map([
  ["maxLength", "max"],
  ["maxSize", "max"],
  ["minLength", "min"],
  ["minSize", "min"],
  ...named(["endsWith", "includes", "length", "lowercase", "mime"]),
  ...named(["gt", "gte", "lt", "lte", "multipleOf", "negative"]),
  ...named(["nonnegative", "nonpositive", "normalize", "overwrite"]),
  ...named(["positive", "refine", "regex", "size", "startsWith"]),
  ...named(["superRefine", "toLowerCase", "toUpperCase", "trim"]),
  ...named(["uppercase"]),
]);
const INSIDE_CHECK = new Map([...CHECKS, ["int", "int"]]);

const FITS_EVERY_SCHEMA = new Set(["overwrite", "refine", "superRefine"]);
const CHANGES_THE_KIND = new Set([...WRAPPERS.values(), "transform"]);
const NEEDS_NO_BRACKETS = /^(?:CallExpression|Identifier|MemberExpression)$/u;

const LEFT_TO_RIGHT =
  "so every schema reads from left to right. A schema from a file with zod/mini has no methods: import zod in that file.";

const calledOn = (node: Node | undefined) =>
  text(child(node, "callee", "object"), "name");
const method = (node: Node | undefined) =>
  text(child(node, "callee", "property"), "name");
const isFromZod = (node: Node | undefined) => calledOn(node) === "z";

const hasSpread = (nodes: Node[]) =>
  nodes.some(({ type }) => type === "SpreadElement");

function call(source: Source, name: string, given: Node[]): string {
  const [only] = given;
  if (name === "pipe" && isFromZod(only) && method(only) === "transform") {
    return call(source, "transform", list(only, "arguments"));
  }
  return `.${name}(${given.map((each) => source.getText(each)).join(", ")})`;
}

function asMethod(source: Source, node: Node, name: string): Edit[] {
  const given = list(node, "arguments");
  const [schema, ...others] = given;
  if (!schema || hasSpread(given)) {
    return [];
  }
  const words = source.getText(schema);
  const start = NEEDS_NO_BRACKETS.test(schema.type) ? words : `(${words})`;
  return [[node.range, start + call(source, name, others)]];
}

function hasKnownKind(node: Node | undefined): boolean {
  const before = child(node, "callee", "object");
  if (!before || CHANGES_THE_KIND.has(method(node))) {
    return false;
  }
  return (
    isFromZod(node) ||
    text(child(before, "object"), "name") === "z" ||
    hasKnownKind(before)
  );
}

function asMethods(source: Source, node: Node): Edit[] {
  const schema = child(node, "callee", "object");
  const calls = list(node, "arguments").map((check) => ({
    name: isFromZod(check) ? INSIDE_CHECK.get(method(check)) : undefined,
    given: list(check, "arguments"),
  }));
  const isSure = calls.every(
    ({ name = "", given }) =>
      name !== "" &&
      !hasSpread(given) &&
      (FITS_EVERY_SCHEMA.has(name) || hasKnownKind(schema)),
  );
  if (!schema || !isSure) {
    return [];
  }
  const words = calls.map(({ name = "", given }) => call(source, name, given));
  return [[[schema.range[1], node.range[1]], words.join("")]];
}

const isCheck = (node: Node | undefined) =>
  node?.type === "CallExpression" && method(node) === "check";

function checkZodCall(source: Source, report: Report, node: Node) {
  const wrapper = WRAPPERS.get(method(node));
  const check = CHECKS.get(method(node));
  if (wrapper !== undefined) {
    report(
      node,
      `Write schema.${wrapper}(...), such as z.string().optional(), ${LEFT_TO_RIGHT}`,
      asMethod(source, node, wrapper),
    );
  } else if (check !== undefined && !isCheck(node.parent)) {
    report(
      node,
      `Write schema.${check}(...), such as z.string().min(1), ${LEFT_TO_RIGHT}`,
    );
  }
}

export function zodHabits(source: Source, report: Report): Visitor {
  const state = { hasZod: false };
  const renamed = new Map<string, string>();
  return {
    "ImportDeclaration[source.value='zod'] > ImportSpecifier": (node) => {
      const local = text(child(node, "local"), "name");
      const wrapper = WRAPPERS.get(text(child(node, "imported"), "name"));
      state.hasZod ||= local === "z";
      if (wrapper !== undefined) {
        renamed.set(local, wrapper);
        const [variable] = source.getDeclaredVariables(node);
        report(
          node,
          `Do not import ${wrapper} from zod. Write schema.${wrapper}(...), ${LEFT_TO_RIGHT}`,
          variable?.references.length === 0
            ? [withoutImport(source, node)]
            : [],
        );
      }
    },
    CallExpression: (node) => {
      const wrapper = renamed.get(text(child(node, "callee"), "name"));
      if (wrapper !== undefined) {
        report(
          node,
          `Write schema.${wrapper}(...), ${LEFT_TO_RIGHT}`,
          asMethod(source, node, wrapper),
        );
      } else if (state.hasZod && isFromZod(node)) {
        checkZodCall(source, report, node);
      } else if (
        state.hasZod &&
        isCheck(node) &&
        list(node, "arguments").some((each) => isFromZod(each))
      ) {
        report(
          node,
          `Write each check as a method, such as z.string().trim().min(1), not .check(z.trim(), z.minLength(1)), ${LEFT_TO_RIGHT}`,
          asMethods(source, node),
        );
      }
    },
    "CallExpression[callee.property.name='int']": (node) => {
      const schema = child(node, "callee", "object");
      let first = schema;
      while (first && !isFromZod(first)) {
        first = child(first, "callee", "object");
      }
      if (method(first) !== "number") {
        return;
      }
      const given = [...list(first, "arguments"), ...list(node, "arguments")];
      report(
        node,
        "Write z.int(), which refuses text and fractions, not z.number().int().",
        first === schema && given.length === 0 ? [[node.range, "z.int()"]] : [],
      );
    },
  };
}
