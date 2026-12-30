import type { Node, Report, Visitor } from "./repairs.ts";
import { child, text } from "./repairs.ts";

const TOP_CONSTANT =
  ":matches(Program, Program > ExportNamedDeclaration) > VariableDeclaration[kind='const'] > VariableDeclarator[id.type='Identifier'][init]";
const TIMER = "lib/timer.ts";
const SHARED = /^(?:MINUTE|HOUR|DAY)_MS$/u;
const TIME =
  /(?:^|_)(?:TIMEOUT|TTL|INTERVAL|DELAY|LIFETIME|DEADLINE|BACKOFF|EXPIRY|COOLDOWN|AFTER|SECOND|MINUTE|HOUR|DAY|WEEK)$/u;
const UNIT = /_(?:MS|SECONDS|MINUTES|HOURS|DAYS|WEEKS|MONTHS|YEARS)$/u;
const RATE = /_(?:PER|IN)_[A-Z]+$/u;
const MOMENT =
  /^(?:\w+_)?(?:START|END|FIRST|LAST|OPENING|CLOSING)_(?:SECOND|MINUTE|HOUR|DAY|WEEK)$/u;
const HIGHEST = /^(?:MOST_(?<after>\w+)|(?<before>\w+)_MAX)$/u;

function isNumber(node: Node | undefined): boolean {
  if (node?.type === "BinaryExpression") {
    return isNumber(child(node, "left")) && isNumber(child(node, "right"));
  }
  return node?.type === "Literal"
    ? typeof node.value === "number"
    : node?.type === "Identifier" && UNIT.test(text(node, "name"));
}

function problemOf(name: string, file: string) {
  const highest = HIGHEST.exec(name)?.groups;
  if (highest) {
    return `Name it MAX_${highest.after ?? highest.before}. The highest number that is allowed is always called MAX_X.`;
  }
  if (SHARED.test(name) && file !== TIMER) {
    return `Import ${name} from #/lib/timer.ts, which has MINUTE_MS, HOUR_MS and DAY_MS. jigo fix writes that file.`;
  }
  if (
    TIME.test(name) &&
    !UNIT.test(name) &&
    !RATE.test(name) &&
    !MOMENT.test(name)
  ) {
    return "End the name of a time with its unit, such as _MS or _SECONDS. Import MINUTE_MS, HOUR_MS and DAY_MS from #/lib/timer.ts. If it is not a length of time, say what it is, such as TIMEOUT_STATUS or START_HOUR.";
  }
  return undefined;
}

export const timeHabit = (report: Report, file: string): Visitor => ({
  [TOP_CONSTANT]: (node) => {
    const id = child(node, "id");
    const problem = problemOf(text(id, "name"), file);
    if (id && problem !== undefined && isNumber(child(node, "init"))) {
      report(id, problem);
    }
  },
});
