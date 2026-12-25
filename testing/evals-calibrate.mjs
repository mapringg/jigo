import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import { MIN_AGREEMENT, agreesEnough, labelCounts, labelProblems, labelsHash } from "../core/eval-labels.mjs";
import { readJson, stopOn } from "./evals-files.mjs";
import { askEach, hashOf, requireSetup, scoreOf } from "./evals-judge.mjs";
import { amount, percent } from "./evals-report.mjs";

const SHAPE = '{ "cases": [{ "id": "l01", "question": "<question id>", "answer": <answer>, "pass": true }] }';

const filesOf = ({ name, folder }) => ({
  labelsFile: join(folder, "judge", `${name}.labels.json`),
  calibratedFile: join(folder, "judge", `${name}.calibrated.json`),
});

export async function calibrationNotice(place, { judge, judgeSetup, judgePassMark }) {
  if (!judge) return "";
  const { labelsFile, calibratedFile } = filesOf(place);
  try {
    if ((await readJson(labelsFile)) === undefined) return "";
    const last = await readJson(calibratedFile);
    if (last === undefined)
      return "The judge has not been compared with people's labels yet. To do so, use --calibrate-judge.\n";
    return last?.setup === hashOf(judgeSetup) && last.passMark === judgePassMark
      ? ""
      : "The judge changed since it was last compared with people's labels. To do so again, use --calibrate-judge.\n";
  } catch (error) {
    return `${error.message.replaceAll(/\s+/g, " ")}. Fix or delete that file, then use --calibrate-judge.\n`;
  }
}

const listed = (title, labels) =>
  labels.length > 0 ? ["", title, ...labels.map(({ id, score }) => `- ${id}: score ${score}`)] : [];

export async function calibrateJudge(place, suite, questions, money) {
  const { judge, judgePassMark } = suite;
  if (!judge) throw new Error("--calibrate-judge needs judge, which scores one answer, but this eval has none.");
  requireSetup(suite);
  if (judgePassMark === undefined)
    throw new Error("Set judgePassMark to the lowest score that counts as a pass, above 0 and up to 1.");
  const { labelsFile, calibratedFile } = filesOf(place);
  const data = await readJson(labelsFile);
  if (data === undefined) throw new Error(`Add ${labelsFile} with answers that people judged: ${SHAPE}`);
  const items = questions.map(({ item }) => item);
  stopOn(labelsFile, labelProblems(data, items));
  const labels = labelsHash(data, items);
  const cases = data.cases.map(({ id, question, answer, pass }) => ({ id, question, answer, pass }));
  const byId = new Map(items.map((item) => [item.id, item]));
  const results = await askEach(cases, money, suite.timeLimitMs, async ({ question, answer }, purse, signal) => ({
    score: await scoreOf(judge, suite.parse(byId.get(question)), answer, purse, signal),
  }));
  const failed = results.filter(({ failure }) => failure !== undefined);
  const judged = results.filter(({ failure }) => failure === undefined);
  const lenient = judged.filter(({ pass, score }) => !pass && score >= judgePassMark);
  const strict = judged.filter(({ pass, score }) => pass && score < judgePassMark);
  const isComplete = !money.stop.aborted && failed.length === 0;
  const counts = labelCounts({ cases: judged });
  const agreed = { failures: counts.failures - lenient.length, passes: counts.passes - strict.length };
  const hasPassed = isComplete && agreesEnough(agreed, counts);
  const verdict = hasPassed
    ? "The judge agrees with people often enough."
    : `FAILED: the judge must agree with people on at least ${percent(MIN_AGREEMENT)} of the failures and of the passes.`;
  const lines = [
    `${place.name}, judge calibration: ${results.length} of ${cases.length} labels judged, ${failed.length} failed. Spent ${amount(money.spent())} of ${suite.budget}.`,
    ...(money.stop.aborted ? ["Stopped: the run went over its spending limit."] : []),
    ...failed.map(({ id, failure }) => `- ${id}, failed: ${failure}`),
    `Agreed with people on ${agreed.failures} of ${counts.failures} failures and ${agreed.passes} of ${counts.passes} passes.`,
    ...listed("Too lenient, a person failed these:", lenient),
    ...listed("Too strict, a person passed these:", strict),
    "",
    isComplete ? verdict : "Not saved, because some labels failed or were not judged.",
    "",
  ];
  process.stdout.write(lines.join("\n"));
  if (isComplete) {
    const record = {
      setup: hashOf(suite.judgeSetup),
      passMark: judgePassMark,
      labels,
      calibratedAt: new Date().toISOString().slice(0, 10),
      agreed,
    };
    await writeFile(calibratedFile, `${JSON.stringify(record, null, 2)}\n`);
    process.stdout.write(`Saved: ${calibratedFile}\n`);
  }
  return hasPassed;
}
