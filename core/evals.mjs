import { createHash } from "node:crypto";
import { posix } from "node:path";

import { parse, textOf, walk } from "./source.mjs";
import { runnerOf } from "./test-code.mjs";

const HOME = "apps/<app>/src/lib/evals";
const FOLDER = /^(apps\/[^/]+)\/src\/lib\/evals\//;
const INSIDE = /(?:^|\/)lib\/evals(?:\/|$)/;
const EVAL = /^(apps\/[^/]+)\/src\/lib\/evals\/([a-z\d]+(?:-[a-z\d]+)*)\.evals\.ts$/;
const EVAL_NAME = /\.evals?\.[cm]?[jt]sx?$/;
const DATA = /^(apps\/[^/]+)\/src\/lib\/evals\/(questions|approved)\/(.+)$/;
const CODE = /\.[cm]?[jt]sx?$/;
const HIDES_RUNNER = /^(?:@?vitest|evalite|@?vitest-evals)(?:\/|$)/;
const RUNNER_COMMAND =
  /(?:^|[\s;&|/])(?:vitest|evalite|vitest-evals|jest|mocha|playwright|e2e|node\s+(?:-\S+\s+(?:[^-\s;&|]\S*\s+)?)*--test)(?=$|[\s;&|])/;
const OLD_COMMAND = /^(?:evals$|eval:)/;
const COMMAND = /^(?:evals$|evals?:)/;
const RUNS = /(?<![\w./-])evals:[\w.*${"'`-]|[\w}-]["']?\.evals\.[cm]?[jt]s\b|\bin\s[^\n;]*\*\.evals\.[cm]?[jt]s\b/;
const ARGUMENTS = /\.evals\.ts[^;&|]*/g;
const AUTOMATIC = /^\.(?:github|githooks|husky)\/(?!.*\.md$)/;
const COMMENT = /(?:^|[^\S\n])#(?:[^\S\n].*)?$/gm;
const DATE = /^\d{4}-\d{2}-\d{2}(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2}))?$/;
const MIN_TRIALS = 2;
const GUIDE = "node_modules/@mapringg/jigo/.claude/skills/e2e/references/evals.md";
const HELP = `write each eval as a plain Node script, ${HOME}/<name>.evals.ts`;
const PACKAGES = new Map([
  ["evalite", `which is no longer maintained; ${HELP}`],
  ["vitest-evals", `which runs evals as tests; ${HELP}`],
]);

const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);
const isText = (value) => typeof value === "string" && value.trim() !== "";
const quoted = (ids) => `${ids.slice(0, 5).join(", ")}${ids.length > 5 ? ` and ${ids.length - 5} more` : ""}`;

export const isEvalCode = (file) => FOLDER.test(file);
export const runnerAdvice = (source) => `Remove the import of ${source}; an eval is a plain Node script, not a test.`;

const questionHash = (question) => createHash("sha256").update(JSON.stringify(question)).digest("hex");

function isDate(value) {
  if (!isText(value) || !DATE.test(value) || Number.isNaN(Date.parse(value))) return false;
  const day = value.slice(0, 10);
  return new Date(day).toISOString().startsWith(day);
}

const RESULT = [
  ["hash", isText, 'its "hash", the SHA-256 of its JSON'],
  ["passRate", (value) => Number.isFinite(value) && value >= 0 && value <= 1, 'a "passRate" from 0 to 1'],
  [
    "trials",
    (value) => Number.isInteger(value) && value >= MIN_TRIALS,
    `"trials", how often it ran, at least ${MIN_TRIALS} because one answer can be luck`,
  ],
  ["approvedAt", isDate, 'an "approvedAt" date, such as "2026-01-31"'],
];

function importsOf(file, text) {
  const { program, broken } = parse(file, text);
  if (broken) return [];
  const found = [];
  walk(program, (node) => {
    const isCall = node.type === "CallExpression" && node.callee.name === "require";
    const source = textOf(isCall ? node.arguments[0] : node.source);
    if (source !== null) found.push({ source, line: text.slice(0, node.start).split("\n").length });
  });
  return found;
}

function reachesEvals(file, source) {
  if (!source.startsWith(".")) return INSIDE.test(source);
  return FOLDER.test(`${posix.join(posix.dirname(file), source)}/`);
}

function readData(repo, file, check) {
  let data;
  try {
    data = JSON.parse(repo.read(file));
  } catch (error) {
    repo.report(file, `Fix the JSON; jigo cannot read this file: ${error.message}`);
    return null;
  }
  const problems = check(data);
  for (const message of problems) repo.report(file, message);
  return problems.length > 0 ? null : data;
}

function questionProblems(data) {
  if (!isObject(data) || !Array.isArray(data.cases) || data.cases.length === 0)
    return ['Write an object whose "cases" is a list with at least one question.'];
  const ids = data.cases.map((item) => item?.id);
  const unnamed = ids.findIndex((id) => !isText(id));
  if (unnamed !== -1) return [`Give question ${unnamed + 1} in "cases" an "id", as text that is not empty.`];
  const repeated = [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];
  return repeated.length > 0 ? [`Give each question its own "id"; used more than once: ${quoted(repeated)}.`] : [];
}

function shapeProblems(data, name) {
  if (!isObject(data)) return ["Write the approved results as one JSON object."];
  const found = [];
  if (data.name !== name) found.push(`Set "name" to "${name}", the name of the eval.`);
  if (!isText(data.model)) found.push('Set "model" to the model that answered.');
  if (!isObject(data.questions))
    return [...found, 'Set "questions" to an object with the results of each question id.'];
  for (const [key, passes, wanted] of RESULT) {
    const wrong = Object.entries(data.questions)
      .filter(([, result]) => !passes(result?.[key]))
      .map(([id]) => id);
    if (wrong.length > 0) found.push(`Give each question ${wanted}; wrong or missing for ${quoted(wrong)}.`);
  }
  return found;
}

function matchProblems(approved, questions, name) {
  const results = new Map(Object.entries(approved.questions));
  const ids = new Set(questions.cases.map(({ id }) => id));
  const stale = questions.cases.filter((item) => results.get(item.id)?.hash !== questionHash(item)).map(({ id }) => id);
  const extra = [...results.keys()].filter((id) => !ids.has(id));
  return [
    ...(stale.length > 0
      ? [
          `These questions are new or changed since the approval: ${quoted(stale)}; run evals:${name} on them, then approve the new results.`,
        ]
      : []),
    ...(extra.length > 0 ? [`Delete the results of questions that no longer exist: ${quoted(extra)}.`] : []),
  ];
}

function command(repo, app, name) {
  const file = `${app}/package.json`;
  const script = repo.manifests.get(file)?.scripts?.[`evals:${name}`];
  const path = `src/lib/evals/${name}.evals.ts`;
  const runs = new RegExp(
    String.raw`(?:^|[\s;&|])node\s+(?:-\S+\s+(?:[^-\s;&|]\S*\s+)?)*(?:\./)?${path.replaceAll(".", String.raw`\.`)}(?=$|[\s;&|])`,
  );
  if (!script || !runs.test(script)) repo.report(file, `Add an evals:${name} script that runs "node ${path}".`);
}

function results(repo, app, name) {
  const [questionsFile, approvedFile] = ["questions", "approved"].map(
    (kind) => `${app}/src/lib/evals/${kind}/${name}.json`,
  );
  let questions = null;
  if (repo.files.includes(questionsFile)) questions = readData(repo, questionsFile, questionProblems);
  else repo.report(questionsFile, `Add the questions of ${name}.evals.ts: { "cases": [{ "id": "...", ... }] }.`);
  if (!repo.files.includes(approvedFile)) {
    repo.report(
      approvedFile,
      `Add the last approved results: run evals:${name}, check them, then save name, model and, for each question, hash, passRate, trials and approvedAt.`,
    );
    return;
  }
  const approved = readData(repo, approvedFile, (data) => shapeProblems(data, name));
  if (questions && approved)
    for (const message of matchProblems(approved, questions, name)) repo.report(approvedFile, message);
}

function places(repo, evals) {
  for (const file of repo.files) {
    if (EVAL_NAME.test(file) && !EVAL.test(file) && !repo.strays.has(file))
      repo.report(file, `Move this eval to ${HOME}/<name>.evals.ts, with a kebab-case name.`);
    const [, app, kind, rest] = DATA.exec(file) ?? [];
    if (app && !evals.some((item) => item.app === app && `${item.name}.json` === rest))
      repo.report(file, `Delete or rename it; ${kind}/ holds only <name>.json, one for each <name>.evals.ts.`);
  }
  const apps = new Set(repo.files.map((file) => FOLDER.exec(file)?.[1]).filter(Boolean));
  for (const app of apps)
    if (!evals.some((item) => item.app === app))
      repo.report(`${app}/src/lib/evals`, "Name the file that starts each eval <name>.evals.ts; this folder has none.");
}

function code(repo) {
  const hasEvals = repo.files.some(isEvalCode);
  for (const file of repo.files) {
    if (!CODE.test(file) || repo.strays.has(file)) continue;
    const isInside = isEvalCode(file);
    if (!isInside && !hasEvals) continue;
    const text = repo.read(file);
    if (!isInside && !text.includes("evals")) continue;
    for (const { source, line } of importsOf(file, text)) {
      if (isInside && (runnerOf(source) || HIDES_RUNNER.test(source)))
        repo.report(`${file}:${line}`, runnerAdvice(source));
      if (!isInside && reachesEvals(file, source))
        repo.report(
          `${file}:${line}`,
          `Remove the import of ${source}; only evals use eval code. Move what the app or its tests need out of src/lib/evals/.`,
        );
    }
  }
}

function commands(repo, evals) {
  for (const [file, { scripts = {} }] of repo.manifests)
    for (const [script, text] of Object.entries(scripts)) {
      const isEval = evals.some(({ app, name }) => file === `${app}/package.json` && script === `evals:${name}`);
      if (isEval && RUNNER_COMMAND.test(text.replace(ARGUMENTS, "")))
        repo.report(file, `Take the test runner out of the ${script} script; an eval is a plain Node script.`);
      if (isEval) continue;
      if (COMMAND.test(script))
        repo.report(
          file,
          `Remove or rename the ${script} script; an eval command is evals:<name> in its app, for ${HOME}/<name>.evals.ts.`,
        );
      else if (RUNS.test(text))
        repo.report(
          file,
          `Take the eval out of the ${script} script; evals cost money and run only by their own command.`,
        );
    }
  for (const file of repo.files)
    if (AUTOMATIC.test(file) && RUNS.test(repo.read(file).replace(COMMENT, "")))
      repo.report(file, "Take the eval out of this file; evals cost money and never run in CI or a Git hook.");
}

function packages(repo) {
  for (const [file, { dependencies, devDependencies }] of repo.manifests)
    for (const name of Object.keys({ ...dependencies, ...devDependencies }))
      if (PACKAGES.has(name)) repo.report(file, `Remove ${name}, ${PACKAGES.get(name)}.`);
}

const isOld = (repo, evals) =>
  repo.files.some((file) => EVAL_NAME.test(file) && !EVAL.test(file)) ||
  (evals.length === 0 && repo.files.some(isEvalCode)) ||
  [...repo.manifests.values()].some(
    ({ scripts = {}, dependencies, devDependencies }) =>
      Object.keys(scripts).some((name) => OLD_COMMAND.test(name)) ||
      Object.keys({ ...dependencies, ...devDependencies }).some((name) => PACKAGES.has(name)),
  );

export function evalProblems({ files, manifests, read, strays }, known) {
  const found = [];
  const repo = { files, manifests, read, strays, report: (file, message) => found.push(`${file}: ${message}`) };
  const evals = files
    .map((file) => EVAL.exec(file))
    .filter(Boolean)
    .map(([, app, name]) => ({ app, name }));
  packages(repo);
  places(repo, evals);
  code(repo);
  for (const { app, name } of evals) {
    command(repo, app, name);
    results(repo, app, name);
  }
  commands(repo, evals);
  const added = [...new Set(found)].filter((message) => !known.includes(message));
  if (added.length < 2 || !isOld(repo, evals)) return added;
  return [
    `AI evals: Move them to the standard layout; ${GUIDE} says how. Change all of these:\n${added.map((message) => `  - ${message}`).join("\n")}`,
  ];
}
