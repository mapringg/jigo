import type { Node, Report, Visitor } from "./repairs.ts";
import { child, text } from "./repairs.ts";

const TOP_CONSTANT =
  ":matches(Program, Program > ExportNamedDeclaration) > VariableDeclaration[kind='const'] > VariableDeclarator[id.type='Identifier'][init]";
const TIMER = "lib/timer.ts";
const SHARED = /^(?:MINUTE|HOUR|DAY)_MS$/u;
const TIME = /(?:^|_)(?:TIMEOUT|TTL|INTERVAL|DELAY|LIFETIME|EXPIRY|COOLDOWN)$/u;
const MAYBE_TIME =
  /(?:^|_)(?:DEADLINE|BACKOFF|AFTER|SECOND|MINUTE|HOUR|DAY|WEEK)$/u;
const UNIT = /_(?:MS|SECONDS|MINUTES|HOURS|DAYS|WEEKS|MONTHS|YEARS)$/u;
const EXACT_MS = new Set([60_000, 3_600_000, 86_400_000, 604_800_000]);
const RATE = /_(?:PER|IN|OF)_[A-Z]+$/u;
const MOMENT =
  /^(?:\w+_)?(?:START|END|FIRST|LAST|OPENING|CLOSING)_(?:SECOND|MINUTE|HOUR|DAY|WEEK)$/u;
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

function isLength(node: Node | undefined): boolean {
  if (node?.type === "BinaryExpression") {
    return isLength(child(node, "left")) || isLength(child(node, "right"));
  }
  return node?.type === "Literal"
    ? node.value === 60
    : UNIT.test(text(node, "name"));
}

const isPlainlyTime = (value: Node | undefined) =>
  value?.type === "Literal"
    ? EXACT_MS.has(Number(value.value))
    : value?.type === "BinaryExpression" && isLength(value);

const lacksUnit = (name: string, value: Node | undefined) =>
  !UNIT.test(name) &&
  !RATE.test(name) &&
  !MOMENT.test(name) &&
  (TIME.test(name) || (MAYBE_TIME.test(name) && isPlainlyTime(value)));

function problemOf(name: string, file: string, value: Node | undefined) {
  const highest = HIGHEST.exec(name)?.groups;
  if (highest) {
    const better = `MAX_${highest.after ?? highest.before}`;
    const unit = lacksUnit(better, value)
      ? "_MS, or with another unit such as _SECONDS"
      : "";
    return `Name it ${better}${unit}. The highest number that is allowed is always called MAX_X.`;
  }
  if (SHARED.test(name) && file !== TIMER) {
    return `Import ${name} from #/lib/timer.ts, which has MINUTE_MS, HOUR_MS and DAY_MS. jigo fix writes that file.`;
  }
  if (lacksUnit(name, value)) {
    return "End the name of a time with its unit, such as _MS or _SECONDS. Import MINUTE_MS, HOUR_MS and DAY_MS from #/lib/timer.ts. If it is not a length of time, say what it is, such as TIMEOUT_STATUS or START_HOUR.";
  }
  return undefined;
}

export const timeHabit = (report: Report, file: string): Visitor => ({
  [TOP_CONSTANT]: (node) => {
    const id = child(node, "id");
    const value = child(node, "init");
    const problem = problemOf(text(id, "name"), file, value);
    if (id && problem !== undefined && isNumber(value)) {
      report(id, problem);
    }
  },
});
