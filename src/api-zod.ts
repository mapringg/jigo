import type { Node, Report, Source, Visitor } from "./repairs.ts";
import { child, list, text } from "./repairs.ts";

const named = (names: string) =>
  names.split(" ").map((name) => [name, name] as const);

const WRAPPERS = new Map([
  ["_default", "default"],
  ...named("catch keyof nonoptional nullable nullish"),
  ...named("optional pipe prefault readonly"),
]);

const CHECKS = new Map([
  ["maxLength", "max"],
  ["maxSize", "max"],
  ["minLength", "min"],
  ["minSize", "min"],
  ...named("endsWith gt gte includes length lowercase lt lte mime"),
  ...named("multipleOf negative nonnegative nonpositive normalize"),
  ...named("overwrite positive refine regex size startsWith superRefine"),
  ...named("toLowerCase toUpperCase trim uppercase"),
]);

const LEFT_TO_RIGHT =
  "so every schema reads from left to right. A schema from a file with zod/mini has no methods: import zod in that file.";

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
    "ImportDeclaration[source.value='zod'] > ImportSpecifier": (node) => {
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
      const check = isOfZod ? CHECKS.get(method(node)) : undefined;
      if (wrapper !== undefined) {
        report(
          node,
          `Write schema.${wrapper}(...), such as z.string().optional(), ${LEFT_TO_RIGHT}`,
        );
      } else if (check !== undefined && !isCheck(node.parent)) {
        report(
          node,
          `Write schema.${check}(...), such as z.string().min(1), ${LEFT_TO_RIGHT}`,
        );
      } else if (
        isCheck(node) &&
        list(node, "arguments").some((each) => isZodCall(each))
      ) {
        report(
          node,
          `Write each check as a method, such as z.string().trim().min(1), not .check(z.trim(), z.minLength(1)), ${LEFT_TO_RIGHT} A schema after .transform(...) has no such method either: write .pipe(z.string().min(1)) there.`,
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
