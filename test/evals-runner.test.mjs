import { deepEqual, doesNotMatch, equal, match } from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { test } from "node:test";

import { appTestProblems } from "../core/app-tests.mjs";
import { initRepo } from "./git.mjs";
import { tree } from "./tree.mjs";

const JIGO = join(import.meta.dirname, "..");
const FOLDER = "apps/api/src/lib/evals";
const CASES = [
  { id: "c01", want: "4" },
  { id: "c02", want: "7" },
];
const json = (value) => JSON.stringify(value);

const SUITE = `
import { appendFileSync } from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { runEvals } from ${json(join(JIGO, "testing", "evals.mjs"))};

const never = () => new Promise(() => {});
const log = (line) => appendFileSync("calls.log", line + "\\n");
const suite = {
  model: "model-a",
  trials: 2,
  budget: 100,
  parse: (item) => item,
  task: async ({ id, want }, { spend }) => {
    log(id);
    spend(1);
    return want;
  },
  checks: ({ want }, answer) => ({ "the number": answer === want }),
};
const results = await runEvals(import.meta.url, { ...suite, ...(CHANGES) });
log("returned " + results.length);
`;

function evalRepo(t, changes = "{}", cases = CASES) {
  const root = tree(t, {
    "package.json": json({ scripts: { test: "pnpm -r test" } }),
    ".gitignore": "node_modules\ncalls.log\n",
    "apps/api/package.json": json({ scripts: { "evals:answers": "node src/lib/evals/answers.evals.ts" } }),
    [`${FOLDER}/answers.evals.ts`]: SUITE.replace("CHANGES", () => changes),
    [`${FOLDER}/questions/answers.json`]: json({ cases }),
  });
  const cwd = join(root, "apps/api");
  const approved = join(root, FOLDER, "approved/answers.json");
  return {
    root,
    approved,
    change: (now) =>
      writeFileSync(
        join(root, FOLDER, "answers.evals.ts"),
        SUITE.replace("CHANGES", () => now),
      ),
    ask: (now) => writeFileSync(join(root, FOLDER, "questions/answers.json"), json({ cases: now })),
    readApproved: () => JSON.parse(readFileSync(approved, "utf8")),
    calls: () =>
      existsSync(join(cwd, "calls.log")) ? readFileSync(join(cwd, "calls.log"), "utf8").trim().split("\n") : [],
    saved: () => readdirSync(join(cwd, "node_modules/.evals")).map((name) => join(cwd, "node_modules/.evals", name)),
    async run(...args) {
      const child = spawn(process.execPath, ["src/lib/evals/answers.evals.ts", ...args], { cwd, timeout: 30_000 });
      const [printed, errors] = await Promise.all([text(child.stdout), text(child.stderr), once(child, "close")]);
      return { code: child.exitCode, printed, errors, file: /Results: (.+)/.exec(printed)?.[1] };
    },
  };
}

test("each question runs several times, and approving is a separate step that jigo check accepts", async (t) => {
  const repo = evalRepo(t);
  const { code, printed, file } = await repo.run();
  equal(code, 0, printed);
  match(printed, /4 of 4 runs finished, 0 failed\. Spent 4 of 100\./);
  match(printed, /\| c01 \| 2 \| 100% \| – \|/);
  equal(existsSync(repo.approved), false);
  equal(repo.calls().length, 5);
  equal(repo.calls().at(-1), "returned 4");

  const approval = await repo.run("--approve", file);
  equal(approval.code, 0, approval.errors);
  match(approval.printed, /- c01: new → 100%/);
  equal(repo.calls().length, 6, "approving asks no model");
  const { name, model, questions } = repo.readApproved();
  deepEqual([name, model, Object.keys(questions)], ["answers", "model-a", ["c01", "c02"]]);
  deepEqual([questions.c01.passRate, questions.c01.trials], [1, 2]);
  initRepo(repo.root);
  deepEqual(
    appTestProblems(repo.root).filter((problem) => problem.includes("evals")),
    [],
  );
});

test("every way a trial can fail counts as a loss and fails the command", async (t) => {
  const late = "timeLimitMs: 300, task: async (_question, { spend, signal }) => { spend(1);";
  const cases = [
    ['{ task: async () => { throw new Error("Refused"); } }', /failed: Refused/],
    ["{ task: () => { throw Object.assign(new Error('x'), { message: undefined }); } }", /It crashed/],
    [`{ ${late} await wait(3000, 0, { signal }); return "4"; } }`, /did not finish in time/],
    [`{ ${late} await never(); } }`, /did not finish in time[\s\S]*ignored the signal to stop/],
    [
      `{ ${late} const end = performance.now() + 400; while (performance.now() < end); return "4"; } }`,
      /did not finish in time/,
    ],
    ...["undefined", "null", '""', '" \\n"'].map((answer) => [
      `{ task: async (_question, { spend }) => { spend(1); return ${answer}; } }`,
      /gave no answer/,
    ]),
    ["{ task: async ({ want }) => want }", /The task reported no cost/],
    ["{ task: async ({ want }, { spend }) => { spend(NaN); return want; } }", /spend\(\) got NaN/],
    ["{ checks: () => ({}) }", /No check in code covers this question/],
    ["{ checks: () => ({ fact: 1 }) }", /gave 1, not true or false/],
    ['{ judge: async () => { throw new Error("Judge down"); } }', /failed: Judge down/],
    ["{ judge: async () => 1 }", /The judge reported no cost/],
    ["{ judge: async (_question, _answer, { spend }) => { spend(1); return 7; } }", /The judge gave 7/],
  ];
  await Promise.all(
    cases.map(async ([changes, reason]) => {
      const repo = evalRepo(t, changes, [CASES[0]]);
      const { code, printed, errors, file } = await repo.run();
      equal(code, 1, changes + printed + errors);
      match(printed, reason, changes);
      match(printed, /2 of 2 runs finished, 2 failed/);
      match(printed, /\| c01 \| 2 \| 0% \|/);
      const approval = await repo.run("--approve", file);
      equal(approval.code, 1);
      match(approval.errors, /no question that finished every trial without a failure/);
    }),
  );
  const quit = await evalRepo(t, "{ task: async () => process.exit(0) }").run();
  equal(quit.code, 1);
});

test("a wrong answer lowers the pass rate but is not a failure", async (t) => {
  const repo = evalRepo(t, '{ checks: ({ id }) => ({ "the number": id === "c01", unit: true }) }');
  const { code, printed, file } = await repo.run();
  equal(code, 0, printed);
  match(printed, /- c02, trial 1, wrong: the number\n/);
  match(printed, /\| c02 \| 2 \| 0% \|/);
  equal((await repo.run("--approve", file)).code, 0);
  equal(repo.readApproved().questions.c02.passRate, 0);
});

test("the spending limit stops the run, and unfinished questions cannot be approved", async (t) => {
  const many = Array.from({ length: 20 }, (_, index) => ({ id: `c${index}`, want: "4" }));
  const repo = evalRepo(t, "{ budget: 10 }", many);
  const { code, printed, file } = await repo.run();
  equal(code, 1);
  match(printed, /Stopped: the run went over its spending limit/);
  const started = repo.calls().filter((line) => !line.startsWith("returned")).length;
  equal(started >= 11 && started <= 15, true, `${started} calls`);
  const approval = await repo.run("--approve", file);
  equal(approval.code, 0, approval.errors);
  match(approval.printed, /Still without approved results: .*c19/);
  equal(
    Object.values(repo.readApproved().questions).every(({ trials }) => trials === 2),
    true,
  );

  const stuck = await evalRepo(t, "{ budget: 1, task: async (_q, { spend }) => { spend(1); await never(); } }").run();
  equal(stuck.code, 1);
  match(stuck.printed, /Stopped: [\s\S]*ignored the signal to stop/);
});

test("a baseline is judged blind beside the new version, and only the new version is approved", async (t) => {
  const baseline = (judge) =>
    `{ budget: 1000, baseline: { model: "model-b", task: async (_question, { spend }) => { spend(1); return "old"; }, judge: async (_question, pair, { spend }) => { spend(1); ${judge} } } }`;
  const repo = evalRepo(
    t,
    baseline('log("first " + (pair.first === "old")); return pair.first === "old" ? "second" : "first";'),
    Array.from({ length: 20 }, (_, index) => ({ id: `c${index}`, want: "4" })),
  );
  const { code, printed, file } = await repo.run();
  equal(code, 0, printed);
  match(printed, /model-a against model-b/);
  match(printed, /\| All \| 40 \| 100% \| – \| 0% \| 40 \| 0 \| 0 \|/);
  equal(new Set(repo.calls().filter((line) => line.startsWith("first"))).size, 2, "the order changes");
  equal((await repo.run("--approve", file)).code, 0);
  deepEqual([repo.readApproved().model, repo.readApproved().questions.c0.preferred], ["model-a", 1]);

  const same = await evalRepo(t, baseline('return "same";')).run();
  match(same.printed, /\| All \| 4 \| 100% \| – \| 0% \| 0 \| 4 \| 0 \|/);
  const odd = await evalRepo(t, baseline('return "both";')).run();
  equal(odd.code, 1);
  match(odd.printed, /The judge gave both, not first, second or same/);
});

test("a clearly worse question fails the command only when a second run agrees", async (t) => {
  const repo = evalRepo(t);
  await repo.run("--approve", (await repo.run()).file);
  repo.change('{ task: async (_question, { spend }) => { spend(1); return "4"; } }');
  const worse = await repo.run();
  equal(worse.code, 1);
  match(worse.printed, /6 of 6 runs finished, 0 failed/);
  match(worse.printed, /Clearly worse than approved, in two runs: c02\n/);

  repo.change(
    '{ task: async ({ id, want }, { spend }) => { spend(1); log("again " + id); return id === "c02" && repeats++ < 2 ? "4" : want; } }',
  );
  const source = join(repo.root, FOLDER, "answers.evals.ts");
  writeFileSync(source, `let repeats = 0;\n${readFileSync(source, "utf8")}`);
  const unlucky = await repo.run();
  equal(unlucky.code, 0, unlucky.printed);
  doesNotMatch(unlucky.printed, /Clearly worse/);
  match(unlucky.printed, /\| c02 \| 4 \| 50% \| 100% \|/);
});

test("an edited question runs and is approved alone", async (t) => {
  const repo = evalRepo(t);
  await repo.run("--approve", (await repo.run()).file);
  const before = repo.readApproved().questions;
  repo.ask([CASES[0], { ...CASES[1], note: "edited" }]);
  const { printed, file } = await repo.run("--changed");
  match(printed, /2 of 2 runs finished/);
  equal((await repo.run("--approve", file)).code, 0);
  const after = repo.readApproved().questions;
  deepEqual(after.c01, before.c01);
  equal(after.c02.hash === before.c02.hash, false);
  match((await repo.run("--changed")).errors, /Nothing to run/);
  match((await repo.run("--only", "c01")).printed, /2 of 2 runs finished/);
  match((await repo.run("--only", "c01,c09")).errors, /do not exist: c09/);

  repo.change('{ model: "model-z" }');
  const other = await repo.run("--only", "c01");
  const refused = await repo.run("--approve", other.file);
  equal(refused.code, 1);
  match(refused.errors, /This run used model-z, but the approved results of 1 other questions used model-a/);
  deepEqual(repo.readApproved().questions, after);
});

test("wrong settings and files stop before anything is spent", async (t) => {
  await Promise.all(
    [
      ["{ trials: 1 }", /Set trials to a whole number from 2/],
      ["{ budget: undefined }", /Set budget/],
      ["{ budget: 0 }", /Set budget/],
      ['{ model: "" }', /Set model/],
      ["{ timeLimitMs: 2 ** 31 }", /Set timeLimitMs/],
    ].map(async ([changes, reason]) => {
      const repo = evalRepo(t, changes);
      const { code, errors } = await repo.run();
      equal(code, 1);
      match(errors, reason);
      deepEqual(repo.calls(), []);
    }),
  );
  const repeated = evalRepo(t, "{}", [CASES[0], CASES[0]]);
  match((await repeated.run()).errors, /used more than once: c01/);
  match((await repeated.run("--approve", "missing.json")).errors, /missing\.json does not exist/);
  deepEqual(repeated.calls(), []);
});

test("the types accept a real suite and refuse a wrong answer type", (t) => {
  const root = tree(t, {
    "package.json": json({ type: "module" }),
    "ok.evals.ts": [
      'import { runEvals } from "@mapringg/jigo/evals";',
      "interface Question { id: string; want: string }",
      'const results = await runEvals("file:///ok.evals.ts", {',
      '  model: "a", trials: 3, budget: 2,',
      '  parse: (item: unknown): Question => ({ id: String(item), want: "4" }),',
      "  task: async (question, { spend, signal }) => { spend(signal.aborted ? 0 : 1); return { text: question.want }; },",
      "  checks: (question, answer) => ({ number: answer.text === question.want }),",
      "  judge: async (_question, answer, { spend }) => { spend(1); return answer.text.length; },",
      "});",
      "export const texts: (string | undefined)[] = results.map(({ answer }) => answer?.text);",
      "// @ts-expect-error a check gives true or false",
      'await runEvals("", { model: "a", trials: 3, budget: 2, parse: String, task: async () => 1, checks: () => ({ a: 1 }) });',
    ].join("\n"),
    "tsconfig.json": json({
      extends: join(JIGO, "typescript/tsconfig.json"),
      compilerOptions: {
        types: [],
        noEmit: true,
        paths: { "@mapringg/jigo/evals": [join(JIGO, "testing/evals.d.ts")] },
      },
      include: ["*.ts"],
    }),
  });
  const { stdout, stderr, status } = spawnSync(join(JIGO, "node_modules/.bin/tsrs"), ["-p", root], {
    encoding: "utf8",
  });
  equal(status, 0, stdout + stderr);
});
