import { isFullSchema } from "./certain.ts";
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

const LENGTHS = ["length", "maxLength", "minLength"];
const SIZES = ["maxSize", "minSize"];
const NUMBERS =
  "gt gte lt lte multipleOf negative nonnegative nonpositive positive".split(
    " ",
  );
const TEXTS =
  "endsWith includes lowercase normalize regex startsWith toLowerCase toUpperCase trim uppercase".split(
    " ",
  );
const CHECKS_OF: Record<string, string[]> = {
  array: LENGTHS,
  bigint: NUMBERS,
  file: [...SIZES, "mime"],
  int: [...NUMBERS, "int"],
  map: [...SIZES, "size"],
  number: [...NUMBERS, "int"],
  set: [...SIZES, "size"],
  string: [...LENGTHS, ...TEXTS],
};
const KEEPS_THE_KIND = new Set([
  ...INSIDE_CHECK.values(),
  "brand",
  "check",
  "describe",
  "meta",
  "nonempty",
]);
const FITS_EVERY_SCHEMA = new Set(["overwrite", "refine", "superRefine"]);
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

type Place = { source: Source; file: string };

function asMethod({ source, file }: Place, node: Node, name: string): Edit[] {
  const given = list(node, "arguments");
  const [schema, ...others] = given;
  if (!schema || hasSpread(given) || !isFullSchema(source, file, schema)) {
    return [];
  }
  const words = source.getText(schema);
  const start = NEEDS_NO_BRACKETS.test(schema.type) ? words : `(${words})`;
  return [[node.range, start + call(source, name, others)]];
}

function kindOf(node: Node | undefined): string {
  const before = child(node, "callee", "object");
  if (!before) {
    return "";
  }
  if (isFromZod(node) || text(child(before, "property"), "name") === "coerce") {
    return method(node);
  }
  return KEEPS_THE_KIND.has(method(node)) ? kindOf(before) : "";
}

function asMethods({ source, file }: Place, node: Node): Edit[] {
  const schema = child(node, "callee", "object");
  const known = CHECKS_OF[kindOf(schema)] ?? [];
  const calls = list(node, "arguments").map((check) => ({
    name: isFromZod(check) ? method(check) : "",
    given: list(check, "arguments"),
  }));
  const isSure = calls.every(
    ({ name, given }) =>
      !hasSpread(given) &&
      (FITS_EVERY_SCHEMA.has(name) || known.includes(name)),
  );
  if (!schema || !isSure || !isFullSchema(source, file, schema)) {
    return [];
  }
  const words = calls.map(({ name, given }) =>
    call(source, INSIDE_CHECK.get(name) ?? name, given),
  );
  return [[[schema.range[1], node.range[1]], words.join("")]];
}

const isCheck = (node: Node | undefined) =>
  node?.type === "CallExpression" && method(node) === "check";

function checkZodCall(place: Place, report: Report, node: Node) {
  const wrapper = WRAPPERS.get(method(node));
  const check = CHECKS.get(method(node));
  if (wrapper !== undefined) {
    report(
      node,
      `Write schema.${wrapper}(...), such as z.string().optional(), ${LEFT_TO_RIGHT}`,
      asMethod(place, node, wrapper),
    );
  } else if (check !== undefined && !isCheck(node.parent)) {
    report(
      node,
      `Write schema.${check}(...), such as z.string().min(1), ${LEFT_TO_RIGHT}`,
    );
  }
}

export function zodHabits(place: Place, report: Report): Visitor {
  const { source } = place;
  const starts = new Map<number, string>();
  const note = (node: Node, use: string) => {
    const [variable] = source.getDeclaredVariables(node);
    for (const { identifier } of variable?.references ?? []) {
      starts.set(identifier.range[0], use);
    }
  };
  const usedAs = (node: Node | undefined) =>
    node?.type === "Identifier" ? starts.get(node.range[0]) : undefined;
  const isZodCall = (node: Node) =>
    usedAs(child(node, "callee", "object")) === "z";
  return {
    "ImportDeclaration[source.value='zod'] > ImportSpecifier": (node) => {
      const local = text(child(node, "local"), "name");
      const wrapper = WRAPPERS.get(text(child(node, "imported"), "name"));
      if (local === "z") {
        note(node, "z");
      }
      if (wrapper !== undefined) {
        note(node, wrapper);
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
      const wrapper = usedAs(child(node, "callee"));
      if (wrapper !== undefined) {
        report(
          node,
          `Write schema.${wrapper}(...), ${LEFT_TO_RIGHT}`,
          asMethod(place, node, wrapper),
        );
      } else if (isZodCall(node)) {
        checkZodCall(place, report, node);
      } else if (
        isCheck(node) &&
        list(node, "arguments").some((each) => isZodCall(each))
      ) {
        report(
          node,
          `Write each check as a method, such as z.string().trim().min(1), not .check(z.trim(), z.minLength(1)), ${LEFT_TO_RIGHT}`,
          asMethods(place, node),
        );
      }
    },
    "CallExpression[callee.property.name='int']": (node) => {
      const schema = child(node, "callee", "object");
      let first = schema;
      while (first && !isFromZod(first)) {
        first = child(first, "callee", "object");
      }
      if (!first || !isZodCall(first) || method(first) !== "number") {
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
