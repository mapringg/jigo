import { bare, memberName } from "../../core/source.mjs";
import { honoRule } from "./hono.mjs";
import { functionOf, lookup } from "./modules.mjs";
import { isTestFile } from "./paths.mjs";
import {
  CHECKED,
  RAW,
  collectionOf,
  driverType,
  isHelper,
  isHelperFile,
  isHollow,
  isSchema,
  mentionsSchema,
  origin,
} from "./record-origin.mjs";
import { isHandTyped } from "./record-types.mjs";
import { usesUnchecked } from "./record-uses.mjs";

const HAND_TYPED =
  "Infer this type from the schema that checks the record: use defineCollection(name, schema) from src/infra, or z.infer<typeof schema>.";
const UNCHECKED =
  "Check this record with its schema where it is read: read it through defineCollection(name, schema) from src/infra, or pass it to schema.parse(); only _id and whether it exists need no check.";
const HOLLOW =
  "Write this schema out field by field; z.any(), a cast and z.custom() without a check accept every record.";
const HELPER =
  "Make defineCollection(name, schema) take the Zod schema, type the collection as z.infer<typeof schema> and return only records that passed schema.parse().";

const HOLDERS = new Set(["Collection", "FindCursor", "AggregationCursor", "AbstractCursor"]);
const TYPED = new Set(["collection", "aggregate", "project"]);
const READS = new Set([
  "find",
  "findOne",
  "findOneAndUpdate",
  "findOneAndDelete",
  "findOneAndReplace",
  "aggregate",
  "distinct",
]);

function statementOf(node) {
  let current = node;
  while (current.parent.type !== "Program") current = current.parent;
  return current;
}

function hasHelper(module) {
  const found = isHelperFile(module) ? lookup("defineCollection", module.program) : null;
  const fn = found && functionOf({ binding: found });
  return fn ? { fn, isChecked: isHelper(fn, "defineCollection", module) } : null;
}

export default honoRule(
  "Read stored MongoDB records through the Zod schema that gives them their type, because a type written by hand hides records that have changed shape.",
  ({ context, where, report }) => {
    if (isTestFile(context.filename)) return {};
    const module = { program: context.sourceCode.ast, where };
    const helper = hasHelper(module);
    const isPartOfHelper = (node) => {
      if (!helper) return false;
      const statement = statementOf(node);
      if (!helper.isChecked) return statement === statementOf(helper.fn);
      return !statement.type.startsWith("Export") || mentionsSchema(statement);
    };
    const problem = (node, message) => {
      if (!isPartOfHelper(node)) report(node, message);
    };
    const checkType = (type, isGeneric) => {
      if (type && isHandTyped(type, module, isGeneric)) problem(type, HAND_TYPED);
    };
    return {
      Program() {
        if (helper && !helper.isChecked && collectionOf(helper.fn, module) === RAW) report(helper.fn, HELPER);
      },
      TSTypeReference(node) {
        if (HOLDERS.has(driverType(node))) checkType(node.typeArguments?.params[0], true);
      },
      CallExpression(node) {
        const callee = bare(node.callee);
        const name = memberName(callee);
        const [type] = node.typeArguments?.params ?? [];
        if (READS.has(name) && origin(callee.object, module) === RAW) {
          if (!TYPED.has(name)) checkType(type);
          if (usesUnchecked(node, context, module)) problem(node, UNCHECKED);
        }
        if (TYPED.has(name)) checkType(type);
        if (callee.type !== "Identifier") return;
        const makes = callee.name === "defineCollection" || type ? collectionOf(node, module) : null;
        if (makes === RAW || makes === CHECKED) checkType(type);
        if (makes !== CHECKED) return;
        for (const arg of node.arguments) if (isSchema(arg, module) && isHollow(arg, module)) problem(arg, HOLLOW);
      },
    };
  },
);
