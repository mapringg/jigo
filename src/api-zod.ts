import type { Node, Report, Source, Visitor } from "./repairs.ts";
import { child, list, text } from "./repairs.ts";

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
    "toUpperCase trim uppercase",
  ].flatMap((names) => names.split(" ")),
);

const LEFT_TO_RIGHT =
  "so every schema reads from left to right. A schema from a file with zod/mini has no methods: import zod in that file.";

const IF_IT_HAS_ONE =
  "as a method of the schema, if it has one, such as z.string().trim().min(1), not z.string().check(z.trim(), z.minLength(1)),";
const WITHOUT_ONE =
  "Some schemas have other methods: z.date() has min and max, not gte and lte. Without a method for it, write .refine(...). After .transform(...), write .pipe(z.string().min(1)).";

const method = (node: Node | undefined) =>
  text(child(node, "callee", "property"), "name");

const isCheck = (node: Node | undefined) =>
  node?.type === "CallExpression" && method(node) === "check";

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
        isOfZod && CHECKS.has(method(node)) && !isCheck(node.parent);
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
      } else if (
        isCheck(node) &&
        list(node, "arguments").some((each) => isZodCall(each))
      ) {
        report(
          node,
          `Write each check ${IF_IT_HAS_ONE} ${LEFT_TO_RIGHT} ${WITHOUT_ONE}`,
        );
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
