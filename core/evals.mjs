import { posix } from "node:path";

import { matchProblems, questionProblems, quoted, shapeProblems } from "./eval-data.mjs";
import { HELD_OUT, calibrationProblems, labelProblems, sharedQuestions } from "./eval-labels.mjs";
import { BROKEN, bare, keyOf, memberName, parse, textOf, walk } from "./source.mjs";
import { runnerOf } from "./test-code.mjs";

const HOME = "apps/<app>/src/lib/evals";
const FOLDER = /^(apps\/[^/]+)\/src\/lib\/evals\//;
const INSIDE = /(?:^|\/)lib\/evals(?:\/|$)/;
const EVAL = /^(apps\/[^/]+)\/src\/lib\/evals\/([a-z\d]+(?:-[a-z\d]+)*)\.evals\.ts$/;
const EVAL_NAME = /\.evals?\.[cm]?[jt]sx?$/;
const DATA = /^(apps\/[^/]+)\/src\/lib\/evals\/(questions|approved)\/(.+)$/;
const LABELS = /^(apps\/[^/]+)\/src\/lib\/evals\/judge\/(.+)\.(labels|calibrated)\.json$/;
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
const GUIDE = "node_modules/@mapringg/jigo/.claude/skills/e2e/references/evals.md";
const RUNNER = "@mapringg/jigo/evals";
const HELP = `write each eval as a plain Node script, ${HOME}/<name>.evals.ts`;
const PACKAGES = new Map([
  ["evalite", `which is no longer maintained; ${HELP}`],
  ["vitest-evals", `which runs evals as tests; ${HELP}`],
]);

export const isEvalCode = (file) => FOLDER.test(file);
export const runnerAdvice = (source) => `Remove the import of ${source}; an eval is a plain Node script, not a test.`;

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

function runnerNames(program) {
  return program.body
    .filter((node) => node.type === "ImportDeclaration" && node.source.value === RUNNER && node.importKind !== "type")
    .flatMap(({ specifiers }) => specifiers)
    .filter(({ imported, importKind }) => imported?.name === "runEvals" && importKind !== "type")
    .map(({ local }) => local.name);
}

function runner(repo, app, name) {
  const file = `${app}/src/lib/evals/${name}.evals.ts`;
  const { program, broken } = parse(file, repo.read(file));
  if (broken) {
    repo.report(file, BROKEN);
    return;
  }
  const names = runnerNames(program);
  const calls = [];
  walk(program, (node) => {
    if (node.type !== "CallExpression" || !names.includes(bare(node.callee).name)) return;
    const [url] = node.arguments.map((argument) => bare(argument));
    if (memberName(url) === "url" && url.object.type === "MetaProperty") calls.push(node);
  });
  if (calls.length === 0)
    repo.report(
      file,
      `Start this eval with runEvals(import.meta.url, { ... }), imported here from ${RUNNER}; a copy or another runner drifts away from the standard.`,
    );
  for (const call of calls) {
    const suite = bare(call.arguments[1]);
    const isOpen = suite?.type !== "ObjectExpression" || suite.properties.some(({ type }) => type === "SpreadElement");
    if (!isOpen && !suite.properties.some((property) => keyOf(property) === "checks"))
      repo.report(
        file,
        "Add checks to runEvals: facts that code can check. Every eval needs them, also one with a judge.",
      );
  }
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
      `Add the last approved results: run evals:${name}, check the results file it saves, then run evals:${name} --approve <that file>.`,
    );
    return questions;
  }
  const approved = readData(repo, approvedFile, (data) => shapeProblems(data, name));
  if (questions && approved)
    for (const message of matchProblems(approved, questions, name)) repo.report(approvedFile, message);
  return questions;
}

function labels(repo, app, name, questions) {
  const [labelsFile, calibratedFile] = ["labels", "calibrated"].map(
    (kind) => `${app}/src/lib/evals/judge/${name}.${kind}.json`,
  );
  if (!repo.files.includes(labelsFile)) {
    if (repo.files.includes(calibratedFile))
      repo.report(calibratedFile, `Put back judge/${name}.labels.json, or delete this file too.`);
    return;
  }
  if (!questions) return;
  const people = readData(repo, labelsFile, (data) => labelProblems(data, questions.cases));
  if (!people) return;
  if (!repo.files.includes(calibratedFile))
    repo.report(
      calibratedFile,
      `Compare the judge with the labels: run evals:${name} --calibrate-judge, then commit this file.`,
    );
  else readData(repo, calibratedFile, (record) => calibrationProblems(record, people, questions.cases, name));
}

function heldOut(repo, sets) {
  for (const { app, name, questions } of sets) {
    if (!name.endsWith(HELD_OUT)) continue;
    const main = name.slice(0, -HELD_OUT.length);
    const other = sets.find((set) => set.app === app && set.name === main);
    if (!other)
      repo.report(
        `${app}/src/lib/evals/${name}.evals.ts`,
        `Add ${main}.evals.ts, the eval you tune with, or take ${HELD_OUT} out of this name.`,
      );
    const shared = sharedQuestions(questions?.cases ?? [], other?.questions?.cases ?? []);
    if (shared.length > 0)
      repo.report(
        `${app}/src/lib/evals/questions/${name}.json`,
        `Take out the questions that ${main} has too, or give a different question its own id: ${quoted(shared)}; a held-out question must be new to the prompt.`,
      );
  }
}

function places(repo, evals) {
  for (const file of repo.files) {
    if (EVAL_NAME.test(file) && !EVAL.test(file) && !repo.strays.has(file))
      repo.report(file, `Move this eval to ${HOME}/<name>.evals.ts, with a kebab-case name.`);
    const [, app, kind, rest] = DATA.exec(file) ?? [];
    if (app && !evals.some((item) => item.app === app && `${item.name}.json` === rest))
      repo.report(file, `Delete or rename it; ${kind}/ holds only <name>.json, one for each <name>.evals.ts.`);
  }
  for (const file of repo.files) {
    const [, app, name, kind] = LABELS.exec(file) ?? [];
    if (app && !evals.some((item) => item.app === app && item.name === name))
      repo.report(file, `Delete or rename it; call it <name>.${kind}.json, for one <name>.evals.ts.`);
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
  const sets = evals.map(({ app, name }) => {
    command(repo, app, name);
    runner(repo, app, name);
    const questions = results(repo, app, name);
    labels(repo, app, name, questions);
    return { app, name, questions };
  });
  heldOut(repo, sets);
  commands(repo, evals);
  const added = [...new Set(found)].filter((message) => !known.includes(message));
  if (added.length < 2 || !isOld(repo, evals)) return added;
  return [
    `AI evals: Move them to the standard layout; ${GUIDE} says how. Change all of these:\n${added.map((message) => `  - ${message}`).join("\n")}`,
  ];
}
