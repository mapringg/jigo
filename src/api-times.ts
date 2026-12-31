import type { Node, Report, Source, Visitor } from "./repairs.ts";
import { child, isTaken, text } from "./repairs.ts";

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

function highestProblem(source: Source, name: string, value: Node | undefined) {
  const highest = HIGHEST.exec(name)?.groups;
  if (!highest) {
    return undefined;
  }
  const better = `MAX_${highest.after ?? highest.before}`;
  const isTime = lacksUnit(better, value);
  const to = isTime ? `${better}_MS` : better;
  const unit = isTime ? ", or with another unit such as _SECONDS" : "";
  const advice = isTaken(source, to)
    ? `Give it a name that starts with MAX_ and says what it limits. ${to} is taken here.`
    : `Name it ${to}${unit}.`;
  return `${advice} The highest number that is allowed is always called MAX_X.`;
}

const unitProblem = (name: string) =>
  SHARED.test(`${name}_MS`)
    ? `Import ${name}_MS from #/lib/timer.ts, which jigo fix writes. If this is not in milliseconds, end the name with its unit, such as ${name}_IN_SECONDS.`
    : "End the name of a time with its unit, such as _MS or _SECONDS. Import MINUTE_MS, HOUR_MS and DAY_MS from #/lib/timer.ts. If it is not a length of time, say what it is, such as TIMEOUT_STATUS or START_HOUR.";

export function numberProblem(
  { source, file }: { readonly source: Source; readonly file: string },
  name: string,
  value: Node | undefined,
) {
  if (!isNumber(value)) {
    return undefined;
  }
  if (SHARED.test(name) && file !== TIMER) {
    return `Import ${name} from #/lib/timer.ts, which has MINUTE_MS, HOUR_MS and DAY_MS. jigo fix writes that file.`;
  }
  return (
    highestProblem(source, name, value) ??
    (lacksUnit(name, value) ? unitProblem(name) : undefined)
  );
}

export const timeHabit = (
  source: Source,
  report: Report,
  file: string,
): Visitor => ({
  [TOP_CONSTANT]: (node) => {
    const id = child(node, "id");
    const name = text(id, "name");
    const problem = numberProblem({ source, file }, name, child(node, "init"));
    if (id && problem !== undefined) {
      report(id, problem);
    }
  },
});
