import type { Node, Report, Source, Visitor } from "./repairs.ts";
import { child, list, text, variableOf } from "./repairs.ts";

const named = (names: string) =>
  names.split(" ").map((name) => [name, name] as const);

const WRAPPERS = new Map([
  ["_default", "default"],
  ...named("catch keyof nonoptional nullable nullish"),
  ...named("optional pipe prefault readonly"),
]);

const CHECKS = new Set(
  [
    "endsWith gt gte includes length lowercase lt lte maxLength maxSize mime",
    "minLength minSize multipleOf negative nonnegative nonpositive normalize",
    "overwrite positive refine regex size startsWith superRefine toLowerCase",
    "slugify toUpperCase trim uppercase",
  ].flatMap((names) => names.split(" ")),
);

const words = (...all: string[]) =>
  new Set(all.flatMap((names) => names.split(" ")));
const EVERY = words("overwrite refine superRefine");
const NUMBERS = words(
  "gt gte lt lte multipleOf negative nonnegative nonpositive positive",
);
const SIZES = new Map([
  ["maxSize", "max"],
  ["minSize", "min"],
]);
const LENGTHS = new Map([
  ["length", "length"],
  ["maxLength", "max"],
  ["minLength", "min"],
]);
const same = (names: Set<string>) =>
  new Map([...names].map((name) => [name, name]));

const METHODS: Record<string, Map<string, string>> = {
  array: LENGTHS,
  bigint: same(NUMBERS),
  date: new Map([
    ["gte", "min"],
    ["lte", "max"],
  ]),
  file: new Map([...SIZES, ["mime", "mime"]]),
  map: new Map([...SIZES, ["size", "size"]]),
  number: same(NUMBERS),
  set: new Map([...SIZES, ["size", "size"]]),
  string: new Map([
    ...LENGTHS,
    ...same(
      words(
        "endsWith includes lowercase normalize regex slugify startsWith",
        "toLowerCase toUpperCase trim uppercase",
      ),
    ),
  ]),
};

const MADE_BY = new Map([
  ...["array", "bigint", "date", "file", "map", "number", "set", "string"].map(
    (name) => [name, name] as const,
  ),
  ...[...words("float32 float64 int int32 uint32")].map(
    (name) => [name, "number"] as const,
  ),
  ...[...words("int64 uint64")].map((name) => [name, "bigint"] as const),
  ...[
    ...words(
      "base64 base64url cidrv4 cidrv6 cuid cuid2 e164 email emoji guid hash hex",
      "hostname httpUrl ipv4 ipv6 jwt ksuid mac nanoid stringFormat ulid url",
      "uuid uuidv4 uuidv6 uuidv7 xid",
    ),
  ].map((name) => [name, "string"] as const),
]);
const isFormatOf = (kind: string, name: string) =>
  name !== kind && MADE_BY.get(name) === kind;

type Made = { kind: string; name: string; isCleaned: boolean };
const UNKNOWN: Made = { kind: "", name: "", isCleaned: false };
const CLEANS =
  /^(?:normalize|overwrite|slugify|toLowerCase|toUpperCase|trim)$/u;

const WRAPS = words(
  "and apply catch default exactOptional nonoptional nullable nullish optional or",
  "pipe prefault readonly transform unwrap",
);

const LEFT_TO_RIGHT =
  "so every schema reads from left to right. A schema from a file with zod/mini has no methods: import zod in that file.";

const IF_IT_HAS_ONE =
  "as a method of the schema, if it has one, such as z.string().trim().min(1), not z.string().check(z.trim(), z.minLength(1)),";
const WITHOUT_ONE =
  "Some schemas have other methods: z.date() has min and max, not gte and lte. Without a method for it, write it inside .check(...).";

const method = (node: Node | undefined) =>
  text(child(node, "callee", "property"), "name");

const isCheck = (node: Node | undefined) =>
  node?.type === "CallExpression" && /^(?:check|with)$/u.test(method(node));

const BETWEEN =
  /^(?:Array|Conditional|Logical|Parenthesized)Expression$|^SpreadElement$/u;

const isInCheck = (node: Node | undefined): boolean =>
  BETWEEN.test(node?.type ?? "") ? isInCheck(node?.parent) : isCheck(node);

export function zodHabits(source: Source, report: Report): Visitor {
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
  function constantOf(node: Node) {
    const [def] = variableOf(source, node)?.defs ?? [];
    const id = child(def?.node, "id");
    const isPlain =
      def?.type === "Variable" &&
      text(def.node.parent, "kind") === "const" &&
      id?.type === "Identifier" &&
      !child(id, "typeAnnotation");
    return isPlain ? child(def.node, "init") : undefined;
  }
  function madeBy(node: Node | undefined, seen: Node[] = []): Made {
    if (node?.type === "Identifier") {
      const init = constantOf(node);
      return init && !seen.includes(init)
        ? madeBy(init, [...seen, init])
        : UNKNOWN;
    }
    const object = child(node, "callee", "object");
    if (node?.type !== "CallExpression" || !object) {
      return UNKNOWN;
    }
    const name = method(node);
    if (usedAs(object) === "z") {
      return { ...UNKNOWN, kind: MADE_BY.get(name) ?? "", name };
    }
    if (
      object.type === "MemberExpression" &&
      usedAs(child(object, "object")) === "z"
    ) {
      const isIso = text(child(object, "property"), "name") === "iso";
      return {
        ...UNKNOWN,
        kind: isIso ? "string" : (MADE_BY.get(name) ?? ""),
      };
    }
    if (name === "array") {
      return { ...UNKNOWN, kind: name, name };
    }
    if (WRAPS.has(name)) {
      return UNKNOWN;
    }
    const made = madeBy(object, seen);
    const cleans =
      CLEANS.test(name) ||
      (isCheck(node) &&
        list(node, "arguments").some(
          (each) => isZodCall(each) && CLEANS.test(method(each)),
        ));
    return { ...made, isCleaned: made.isCleaned || cleans };
  }
  function directly(node: Node) {
    const made = madeBy(child(node, "callee", "object"));
    const methods = METHODS[made.kind];
    const given = list(node, "arguments")
      .filter((each) => isZodCall(each))
      .map((each) => method(each));
    const direct = given.flatMap((name) => {
      const to = EVERY.has(name) ? name : methods?.get(name);
      return to === undefined ? [] : [{ name, to }];
    });
    const format = given.find(
      (name) => made.name === made.kind && isFormatOf(made.kind, name),
    );
    const isCleaned =
      made.isCleaned ||
      given
        .slice(0, given.indexOf(format ?? ""))
        .some((name) => CLEANS.test(name));
    const inPlace = isCleaned
      ? `Write .pipe(z.${format}(...)) after what cleans the value`
      : `Write z.${format}(...) in place of z.${made.name}()`;
    return [
      ...(format === undefined ? [] : [inPlace]),
      ...(direct.length === 0
        ? []
        : [
            `Write ${direct.map(({ to }) => `.${to}(...)`).join("")} as a method of the schema`,
          ]),
    ].map(
      (advice) =>
        `${advice}, not ${given.map((name) => `z.${name}(...)`).join(", ")} in .${method(node)}(...), ${LEFT_TO_RIGHT}`,
    );
  }
  return {
    ":matches(ImportDeclaration[source.value='zod'], ImportDeclaration[source.value='zod/v4']) > ImportSpecifier":
      (node) => {
        const local = text(child(node, "local"), "name");
        const wrapper = WRAPPERS.get(text(child(node, "imported"), "name"));
        if (local === "z") {
          note(node, "z");
        }
        if (wrapper !== undefined) {
          note(node, wrapper);
          report(
            node,
            `Do not import ${wrapper} from zod. Write schema.${wrapper}(...), ${LEFT_TO_RIGHT}`,
          );
        }
      },
    CallExpression: (node) => {
      const isOfZod = isZodCall(node);
      const wrapper =
        usedAs(child(node, "callee")) ??
        (isOfZod ? WRAPPERS.get(method(node)) : undefined);
      const isLoose =
        isOfZod && CHECKS.has(method(node)) && !isInCheck(node.parent);
      if (wrapper !== undefined) {
        report(
          node,
          `Write schema.${wrapper}(...), such as z.string().optional(), ${LEFT_TO_RIGHT}`,
        );
      } else if (isLoose) {
        report(
          node,
          `Write z.${method(node)}(...) ${IF_IT_HAS_ONE} ${LEFT_TO_RIGHT} ${WITHOUT_ONE}`,
        );
      } else if (isCheck(node)) {
        for (const advice of directly(node)) {
          report(node, advice);
        }
      }
    },
    "CallExpression[callee.property.name='int']": (node) => {
      let first = child(node, "callee", "object");
      while (first && !isZodCall(first)) {
        first = child(first, "callee", "object");
      }
      if (method(first) === "number") {
        report(
          node,
          "Write z.int(), which refuses text and fractions, not z.number().int().",
        );
      }
    },
  };
}
