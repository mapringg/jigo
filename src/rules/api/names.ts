import type { Node, Report, Source, Visitor } from "../helpers/repairs.ts";
import { child, isTaken, list, text } from "../helpers/repairs.ts";

const upper = (name: string) =>
  name
    .replaceAll(/(?<=[a-z\d])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])/gu, "_")
    .toUpperCase();

const UPPER = /^[$_]*[A-Z][A-Z\d_$]*$/u;
const CHANGES =
  /^(?:add|clear|copyWithin|delete|fill|pop|push|reverse|set|shift|sort|splice|unshift)$/u;

const cannotUse = (source: Source, name: string) =>
  name in globalThis || isTaken(source, name);

function bare(node: Node | undefined): Node | undefined {
  return /^TS(?:As|Satisfies)Expression$/u.test(node?.type ?? "")
    ? bare(child(node, "expression"))
    : node;
}

const partsOf: Record<string, (node: Node) => (Node | undefined)[]> = {
  Literal: () => [],
  TemplateLiteral: (node) => list(node, "expressions"),
  UnaryExpression: (node) => [child(node, "argument")],
  SpreadElement: (node) => [child(node, "argument")],
  BinaryExpression: (node) => [child(node, "left"), child(node, "right")],
  ArrayExpression: (node) => list(node, "elements"),
  ObjectExpression: (node) => list(node, "properties"),
  Property: (node) => [
    child(node, "value"),
    ...(node.computed === true ? [child(node, "key")] : []),
  ],
  NewExpression: (node) =>
    /^(?:Map|Set)$/u.test(text(child(node, "callee"), "name")) &&
    list(node, "arguments").length === 1
      ? list(node, "arguments")
      : [undefined],
  TaggedTemplateExpression: (node) =>
    text(child(node, "tag", "object"), "name") === "String" &&
    text(child(node, "tag", "property"), "name") === "raw"
      ? list(child(node, "quasi"), "expressions")
      : [undefined],
};

function isFixed(wrapped: Node | undefined): boolean {
  const node = bare(wrapped);
  if (node?.type === "Identifier") {
    return UPPER.test(text(node, "name"));
  }
  const parts = node && partsOf[node.type]?.(node);
  return parts?.every((part) => isFixed(part)) ?? false;
}

function isConstant(wrapped: Node | undefined) {
  const node = bare(wrapped);
  const isName = node?.type === "Identifier";
  const isYesOrNothing = /^(?:true|false|null)$/u.test(text(node, "raw"));
  const isEmpty =
    /^(?:Array|Object)Expression$/u.test(node?.type ?? "") &&
    [...list(node, "elements"), ...list(node, "properties")].length === 0;
  return !isName && !isYesOrNothing && !isEmpty && isFixed(node);
}

const isSame = (a: Node | undefined, b: Node) =>
  a?.range[0] === b.range[0] && a.range[1] === b.range[1];

function isChanged(node: Node): boolean {
  const { parent } = node;
  if (parent?.type === "CallExpression") {
    return (
      text(child(parent, "callee", "object"), "name") === "Object" &&
      text(child(parent, "callee", "property"), "name") === "assign" &&
      isSame(list(parent, "arguments")[0], node)
    );
  }
  if (
    parent?.type !== "MemberExpression" ||
    !isSame(child(parent, "object"), node)
  ) {
    return false;
  }
  const around = parent.parent;
  return (
    around?.type === "UpdateExpression" ||
    around?.operator === "delete" ||
    (around?.type === "AssignmentExpression" &&
      isSame(child(around, "left"), parent)) ||
    (around?.type === "CallExpression" &&
      isSame(child(around, "callee"), parent) &&
      CHANGES.test(text(child(parent, "property"), "name"))) ||
    isChanged(parent)
  );
}

const TOP_CONSTANT =
  ":matches(Program, Program > ExportNamedDeclaration) > VariableDeclaration[kind='const'] > VariableDeclarator[id.type='Identifier']";
const TIMER = "lib/timer.ts";
const SHARED = /^(?:MINUTE|HOUR|DAY)_MS$/u;
const UNIT = /_(?:MS|SECONDS|MINUTES|HOURS|DAYS|WEEKS|MONTHS|YEARS)$/u;
const HIGHEST =
  /^(?:MOST_(?<after>AT_ONCE|[A-Z]*(?<!S|U)S)|(?<before>\w+)_MAX)$/u;

function isNumber(node: Node | undefined): boolean {
  if (node?.type === "BinaryExpression") {
    return isNumber(child(node, "left")) && isNumber(child(node, "right"));
  }
  return node?.type === "Literal"
    ? typeof node.value === "number"
    : node?.type === "Identifier" && UNIT.test(text(node, "name"));
}

function numberProblem(source: Source, file: string, name: string) {
  if (SHARED.test(name) && file !== TIMER) {
    return `Import ${name} from #/lib/timer.ts, which has MINUTE_MS, HOUR_MS and DAY_MS. jigo fix writes that file.`;
  }
  const highest = HIGHEST.exec(name)?.groups;
  if (!highest) {
    return undefined;
  }
  const to = `MAX_${highest.after ?? highest.before}`;
  const advice = isTaken(source, to)
    ? `Give it a name that starts with MAX_ and says what it limits. ${to} is taken here.`
    : `Name it ${to}.`;
  return `${advice} The highest number that is allowed is always called MAX_X.`;
}

export const constantHabit = (
  source: Source,
  report: Report,
  file: string,
): Visitor => ({
  [TOP_CONSTANT]: (node) => {
    const id = child(node, "id");
    const name = text(id, "name");
    const init = child(node, "init");
    const problem = isNumber(init)
      ? numberProblem(source, file, upper(name))
      : undefined;
    if (id && problem !== undefined) {
      report(id, problem);
      return;
    }
    const [variable] = source.getDeclaredVariables(node);
    if (
      !id ||
      !variable ||
      UPPER.test(name) ||
      !isConstant(init) ||
      variable.references.some(({ identifier }) => isChanged(identifier))
    ) {
      return;
    }
    const to = upper(name);
    if (to === name) {
      return;
    }
    const isFree = !cannotUse(source, to);
    report(
      id,
      `Name it ${isFree ? to : `in UPPER_CASE, but not ${to}, which is taken here`}, in this file and in every file that uses it. A constant at the top of a file is UPPER_CASE when it is a text, a number, a pattern, a sum of those, or a list, object, Set or Map. It may hold only those, true, false, null and other UPPER_CASE names. With anything else in it, such as a call or a function, or when this file changes it, it stays camelCase.`,
    );
  },
});
