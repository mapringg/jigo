export const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
export const rate = (results) => mean(results.map(({ passed }) => (passed ? 1 : 0)));
export const percent = (value) => `${(value * 100).toFixed(0)}%`;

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

export function report(run, questions, file) {
  const failed = run.results.filter(({ failure }) => failure !== undefined);
  const wrong = run.results.filter(({ failure, passed: isRight }) => failure === undefined && !isRight);
  const missed = ({ checks }) => Object.keys(checks).filter((name) => !checks[name]);
  return [
    "",
    `${run.name}: ${run.results.length} of ${run.planned} runs finished, ${failed.length} failed. Spent ${Number(run.spent.toPrecision(6))} of ${run.budget}.`,
    ...(run.isStopped ? ["Stopped: the run went over its spending limit."] : []),
    ...failed.map(({ id, trial, failure }) => `- ${id}, trial ${trial}, failed: ${failure}`),
    ...wrong.map((result) => `- ${result.id}, trial ${result.trial}, wrong: ${missed(result).join(", ")}`),
    "",
    ...(run.baseline ? [`${run.model} against ${run.baseline}`, ""] : []),
    ...table(run, questions),
    "",
    ...(run.worse.length > 0 ? [`Clearly worse than approved, in two runs: ${run.worse.join(", ")}`, ""] : []),
    `Results: ${file}`,
    `After checking them, approve with: --approve ${file}`,
    "",
  ].join("\n");
}
