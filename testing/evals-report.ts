import { compared, isLower, mean, rate } from "./evals-compare.ts";
import type { Row } from "./evals-compare.ts";
import type {
  AskedQuestion,
  EvalResult,
  FinishedRun,
  RunRecord,
} from "./evals-types.ts";

type Result = EvalResult<unknown>;
type Column = readonly [
  title: string,
  cell: (
    question: Partial<AskedQuestion>,
    own: readonly Result[],
  ) => string | number | undefined,
];
type Repeat = NonNullable<RunRecord["repeat"]>;

export const percent = (value: number) => `${(value * 100).toFixed(0)}%`;
export const fallsOf = (rows: readonly Row[]) =>
  rows.map(
    ({ id, was, now }) =>
      `- ${id}: ${percent(was.passRate)} → ${percent(now.passRate)}`,
  );
export function totalOf(rows: readonly Row[]) {
  const was = percent(mean(rows.map((row) => row.was.passRate)));
  const now = percent(mean(rows.map((row) => row.now.passRate)));
  return `All ${rows.length} compared questions: ${was} → ${now}`;
}

function judged(results: readonly Result[]) {
  const values = results.flatMap(({ judge }) => judge ?? []);
  return values.length > 0 ? percent(mean(values)) : "–";
}

const passed = (results: readonly { readonly passed: boolean }[]) =>
  results.length > 0 ? percent(rate(results)) : "–";
const count = (results: readonly Result[], winner: Result["winner"]) =>
  results.filter((result) => result.winner === winner).length;

const line = (cells: readonly unknown[]) => `| ${cells.join(" | ")} |`;

function table(run: FinishedRun, questions: readonly AskedQuestion[]) {
  const hasJudge = run.results.some(({ judge }) => judge !== undefined);
  const columns: Column[] = [
    ["Question", ({ id }) => id],
    ["Trials", (_, own) => own.length],
    ["Facts passed", (_, own) => passed(own)],
    [
      "Approved",
      ({ approved }) =>
        approved === undefined ? "–" : percent(approved.passRate),
    ],
  ];
  if (hasJudge) {
    columns.push(["Judge", (_, own) => judged(own)]);
  }
  if (run.baseline !== undefined) {
    columns.push(
      [
        "Baseline facts",
        (_, own) => passed(own.flatMap(({ baseline }) => baseline ?? [])),
      ],
      ["Wins", (_, own) => count(own, "candidate")],
      ["Same", (_, own) => count(own, "same")],
      ["Losses", (_, own) => count(own, "baseline")],
    );
  }
  const row = (question: Partial<AskedQuestion>, own: readonly Result[]) =>
    line(columns.map(([, cell]) => cell(question, own)));
  return [
    line(columns.map(([title]) => title)),
    line(columns.map((_, index) => (index === 0 ? "---" : "--:"))),
    ...questions.map((question) =>
      row(
        question,
        run.results.filter(({ id }) => id === question.id),
      ),
    ),
    row({ id: "All" }, run.results),
  ];
}

const amount = (value: number) => Number(value.toPrecision(6));
const left = (budget: number, spent: number) =>
  amount(budget - spent > budget * 1e-9 ? budget - spent : 0);

export const repeatNotice = (
  { questions, cost }: Repeat,
  budget: number,
  spent: number,
) =>
  `The first run looks worse than approved, so a second run starts now. Questions: ${questions}. Expected cost: about ${amount(cost)}, with ${left(budget, spent)} of the budget left.\n`;

function verdict(run: FinishedRun) {
  if (run.repeat?.isStarted === false) {
    return [
      `NOT CONFIRMED: ${run.hasFallen ? "the total fell by more than chance explains" : "a question passed every trial when approved, but none now"}. A second run would tell whether this was bad luck, but it was not started, because the budget cannot cover it.`,
      `Questions to repeat: ${run.repeat.questions}. Expected cost: about ${amount(run.repeat.cost)}, with ${left(run.budget, run.spent)} of the budget left.`,
      `To allow it, set budget to more than ${amount(run.spent + run.repeat.cost)} and start the eval again.`,
    ];
  }
  if (run.isChecked) {
    return [
      ...(run.broken.length > 0
        ? [
            `FAILED: passed every trial when approved, but none in two runs: ${run.broken.join(", ")}`,
          ]
        : []),
      ...(run.isWorse
        ? [
            "FAILED: the total fell by more than chance explains, counting both runs.",
          ]
        : []),
      ...(run.broken.length === 0 && !run.isWorse
        ? ["The first run looked worse, but the second did not confirm it."]
        : []),
    ];
  }
  return run.isStopped ||
    run.results.some(({ failure }) => failure !== undefined)
    ? [
        "The comparison is not confirmed, because some trials failed or did not finish.",
      ]
    : [];
}

function comparison(run: FinishedRun, questions: readonly AskedQuestion[]) {
  const rows = compared(questions, run.results);
  if (rows.length === 0) {
    return [];
  }
  const lower = rows.filter((row) => isLower(row));
  return [
    lower.length > 0
      ? `Worse than approved, ${lower.length} of ${rows.length} questions:`
      : "No question is worse than approved.",
    ...fallsOf(lower),
    totalOf(rows),
    ...verdict(run),
    "",
  ];
}

const missed = ({ checks = {} }: Result) =>
  Object.keys(checks).filter((name) => checks[name] !== true);

export function report(
  run: FinishedRun & { readonly file: string },
  questions: readonly AskedQuestion[],
) {
  let planned = 0;
  for (const trials of Object.values(run.planned)) {
    planned += trials;
  }
  const failed = run.results.filter(({ failure }) => failure !== undefined);
  const wrong = run.results.filter(
    ({ failure, passed: isRight }) => failure === undefined && !isRight,
  );
  return [
    "",
    `${run.name}: ${run.results.length} of ${planned} runs finished, ${failed.length} failed. Spent ${amount(run.spent)} of ${run.budget}.`,
    ...(run.isStopped
      ? ["Stopped: the run went over its spending limit."]
      : []),
    ...failed.map(
      ({ id, trial, failure }) => `- ${id}, trial ${trial}, failed: ${failure}`,
    ),
    ...wrong.map(
      (result) =>
        `- ${result.id}, trial ${result.trial}, wrong: ${missed(result).join(", ")}`,
    ),
    "",
    ...(run.baseline === undefined
      ? []
      : [`${run.model} against ${run.baseline}`, ""]),
    ...table(run, questions),
    "",
    ...comparison(run, questions),
    `Results: ${run.file}`,
    `After checking them, approve with: --approve ${run.file}`,
    "",
  ].join("\n");
}
