import type { Report, Visitor } from "../helpers/repairs.ts";
import { child, text } from "../helpers/repairs.ts";

const WRAPPERS =
  "/^(_default|catch|keyof|nonoptional|nullable|nullish|optional|pipe|prefault|readonly)$/";
const EVERY = "overwrite|refine|superRefine";
const OF_TEXT =
  "endsWith|includes|length|lowercase|maxLength|minLength|normalize|regex|slugify|startsWith|toLowerCase|toUpperCase|trim|uppercase";
const OF_NUMBER =
  "gt|gte|lt|lte|multipleOf|negative|nonnegative|nonpositive|positive";
const OF_SIZE = "maxSize|mime|minSize|size";
const FORMATS = "email|guid|iso|url|uuid";
const startsWith = (names: string) =>
  `[callee.object.callee.object.name='z'][arguments.0.callee.property.name=/^(${names})$/]`;

const ZOD = String.raw`Program:not(:has(> ImportDeclaration[source.value=/^zod\/(mini|v4\/mini|v4-mini)$/]))`;
const call = (names: string) =>
  `CallExpression[callee.object.name='z'][callee.property.name=/^(${names})$/]`;
const IN_CHECK = "CallExpression[callee.property.name=/^(check|with)$/]";
const checked = (kind: string, names: string, more = "") =>
  `${ZOD} ${IN_CHECK}${more}[callee.object.callee.property.name=/^(${kind})$/]:has(> ${call(names)})`;

const ORDER =
  "so every schema reads from left to right. A schema from a file with zod/mini has no methods: import zod in that file.";
const METHOD = `Write each check as a method of the schema, such as z.string().trim().min(1), not z.string().check(z.trim(), z.minLength(1)), ${ORDER} A format after trim goes in a pipe: z.string().trim().pipe(z.email()).`;

const PATTERNS = {
  [`${ZOD} ${call(`${EVERY}|${OF_TEXT}|${OF_NUMBER}|${OF_SIZE}`)}:not(${IN_CHECK} *)`]: `${METHOD} Without a method for it, write it inside .check(...).`,
  [`${ZOD} ${IN_CHECK}:has(> ${call(EVERY)}), ${checked("string", OF_TEXT)}, ${checked("array", "length|maxLength|minLength")}, ${checked("number|int", OF_NUMBER)}`]:
    METHOD,
  [`${checked("string", FORMATS, startsWith(FORMATS))}, ${checked("number", "int", startsWith("int"))}`]:
    "Start with the format, such as z.email() or z.int(), not z.string().check(z.email()).",
  [`CallExpression[callee.property.name='int'] > MemberExpression ${call("number")}`]:
    "Write z.int(), which refuses text and fractions, not z.number().int().",
};

export const zodHabits = (report: Report): Visitor => ({
  [`ImportDeclaration[source.value=/^zod(\\/v4)?$/] > ImportSpecifier[imported.name=${WRAPPERS}], ${ZOD} CallExpression[callee.object.name='z'][callee.property.name=${WRAPPERS}]`]:
    (node) => {
      const name =
        text(child(node, "imported"), "name") ||
        text(child(node, "callee", "property"), "name");
      report(
        node,
        `Write schema.${name.replace("_", "")}(...), such as z.string().optional(), ${ORDER}`,
      );
    },
  ...Object.fromEntries(
    Object.entries(PATTERNS).map(([pattern, message]) => [
      pattern,
      (node) => report(node, message),
    ]),
  ),
});
