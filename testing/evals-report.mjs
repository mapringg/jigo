import { compared, isLower, mean, rate } from "./evals-compare.mjs";

export const percent = (value) => `${(value * 100).toFixed(0)}%`;
export const fallsOf = (rows) =>
  rows.map(({ id, was, now }) => `- ${id}: ${percent(was.passRate)} → ${percent(now.passRate)}`);
export const totalOf = (rows) => {
  const [was, now] = ["was", "now"].map((side) => percent(mean(rows.map((row) => row[side].passRate))));
  return `All ${rows.length} compared questions: ${was} → ${now}`;
};

function shareOf(results, key) {
  const values = results.map((result) => result[key]).filter((value) => value !== undefined);
  return values.length > 0 ? percent(mean(values)) : "–";
}

const passed = (results) => (results.length > 0 ? percent(rate(results)) : "–");
const count = (results, winner) => results.filter((result) => result.winner === winner).length;

function table(run, questions) {
  const hasJudge = run.results.some(({ judge }) => judge !== undefined);
  const columns = [
    ["Question", ({ id }) => id],
    ["Trials", (_, own) => own.length],
    ["Facts passed", (_, own) => passed(own)],
    ["Approved", ({ approved }) => (approved ? percent(approved.passRate) : "–")],
    ...(hasJudge ? [["Judge", (_, own) => shareOf(own, "judge")]] : []),
    ...(run.baseline
      ? [
          ["Baseline facts", (_, own) => passed(own.map(({ baseline }) => baseline).filter(Boolean))],
          ["Wins", (_, own) => count(own, "candidate")],
          ["Same", (_, own) => count(own, "same")],
          ["Losses", (_, own) => count(own, "baseline")],
        ]
      : []),
  ];
  const line = (cells) => `| ${cells.join(" | ")} |`;
  const row = (question, own) => line(columns.map(([, cell]) => cell(question, own)));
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

function verdict(run) {
  if (run.isChecked)
    return [
      ...(run.broken.length > 0
        ? [`FAILED: passed every trial when approved, but none in two runs: ${run.broken.join(", ")}`]
        : []),
      ...(run.isWorse ? ["FAILED: the total fell by more than chance explains, counting both runs."] : []),
      ...(run.broken.length === 0 && !run.isWorse
        ? ["The first run looked worse, but the second did not confirm it."]
        : []),
    ];
  return run.isStopped || run.results.some(({ failure }) => failure !== undefined)
    ? ["The comparison is not confirmed, because some trials failed or did not finish."]
    : [];
}

function comparison(run, questions) {
  const rows = compared(questions, run.results);
  if (rows.length === 0) return [];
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

export function report(run, questions) {
  const planned = Object.values(run.planned).reduce((sum, count) => sum + count, 0);
  const failed = run.results.filter(({ failure }) => failure !== undefined);
  const wrong = run.results.filter(({ failure, passed: isRight }) => failure === undefined && !isRight);
  const missed = ({ checks }) => Object.keys(checks).filter((name) => !checks[name]);
  return [
    "",
    `${run.name}: ${run.results.length} of ${planned} runs finished, ${failed.length} failed. Spent ${Number(run.spent.toPrecision(6))} of ${run.budget}.`,
    ...(run.isStopped ? ["Stopped: the run went over its spending limit."] : []),
    ...failed.map(({ id, trial, failure }) => `- ${id}, trial ${trial}, failed: ${failure}`),
    ...wrong.map((result) => `- ${result.id}, trial ${result.trial}, wrong: ${missed(result).join(", ")}`),
    "",
    ...(run.baseline ? [`${run.model} against ${run.baseline}`, ""] : []),
    ...table(run, questions),
    "",
    ...comparison(run, questions),
    `Results: ${run.file}`,
    `After checking them, approve with: --approve ${run.file}`,
    "",
  ].join("\n");
}
