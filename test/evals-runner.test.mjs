import { deepEqual, doesNotMatch, equal, match } from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { test } from "node:test";

import { appTestProblems } from "../core/app-tests.mjs";
import { chanceOfFall, fellBeyondChance } from "../testing/evals-compare.mjs";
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
import { runEvals } from "@mapringg/jigo/evals";

const never = () => new Promise(() => {});
const log = (line) => appendFileSync("calls.log", line + "\\n");
const suite = {
  model: "model-a",
  trials: 3,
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
  mkdirSync(join(cwd, "node_modules/@mapringg"), { recursive: true });
  symlinkSync(JIGO, join(cwd, "node_modules/@mapringg/jigo"));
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
  match(printed, /6 of 6 runs finished, 0 failed\. Spent 6 of 100\./);
  match(printed, /\| c01 \| 3 \| 100% \| – \|/);
  equal(existsSync(repo.approved), false);
  equal(repo.calls().length, 7);
  equal(repo.calls().at(-1), "returned 6");

  const approval = await repo.run("--approve", file);
  equal(approval.code, 0, approval.errors);
  match(approval.printed, /- c01: new → 100%/);
  equal(repo.calls().length, 8, "approving asks no model");
  const { name, model, questions } = repo.readApproved();
  deepEqual([name, model, Object.keys(questions)], ["answers", "model-a", ["c01", "c02"]]);
  deepEqual([questions.c01.passRate, questions.c01.trials], [1, 3]);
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
      match(printed, /3 of 3 runs finished, 3 failed/);
      match(printed, /\| c01 \| 3 \| 0% \|/);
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
  match(printed, /\| c02 \| 3 \| 0% \|/);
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
    Object.values(repo.readApproved().questions).every(({ trials }) => trials === 3),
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
  match(printed, /\| All \| 60 \| 100% \| – \| 0% \| 60 \| 0 \| 0 \|/);
  equal(new Set(repo.calls().filter((line) => line.startsWith("first"))).size, 2, "the order changes");
  equal((await repo.run("--approve", file)).code, 0);
  deepEqual([repo.readApproved().model, repo.readApproved().questions.c0.preferred], ["model-a", 1]);

  const same = await evalRepo(t, baseline('return "same";')).run();
  match(same.printed, /\| All \| 6 \| 100% \| – \| 0% \| 0 \| 6 \| 0 \|/);
  const odd = await evalRepo(t, baseline('return "both";')).run();
  equal(odd.code, 1);
  match(odd.printed, /The judge gave both, not first, second or same/);
});

test("a broken question fails the command only when a second run agrees", async (t) => {
  const repo = evalRepo(t);
  await repo.run("--approve", (await repo.run()).file);
  repo.change('{ task: async (_question, { spend }) => { spend(1); return "4"; } }');
  const worse = await repo.run();
  equal(worse.code, 1);
  match(worse.printed, /9 of 9 runs finished, 0 failed/);
  match(
    worse.printed,
    /Worse than approved, 1 of 2 questions:\n- c02: 100% → 0%\nAll 2 compared questions: 100% → 50%\n/,
  );
  match(worse.printed, /FAILED: passed every trial when approved, but none in two runs: c02\n/);

  repo.change(
    '{ task: async ({ id, want }, { spend }) => { spend(1); log("again " + id); return id === "c02" && repeats++ < 3 ? "4" : want; } }',
  );
  const source = join(repo.root, FOLDER, "answers.evals.ts");
  writeFileSync(source, `let repeats = 0;\n${readFileSync(source, "utf8")}`);
  const unlucky = await repo.run();
  equal(unlucky.code, 0, unlucky.printed);
  doesNotMatch(unlucky.printed, /FAILED/);
  match(unlucky.printed, /- c02: 100% → 50%[\s\S]*the second did not confirm it/);
  match(unlucky.printed, /\| c02 \| 6 \| 50% \| 100% \|/);
});

test("an edited question runs and is approved alone", async (t) => {
  const repo = evalRepo(t);
  await repo.run("--approve", (await repo.run()).file);
  const before = repo.readApproved().questions;
  repo.ask([CASES[0], { ...CASES[1], note: "edited" }]);
  const { printed, file } = await repo.run("--changed");
  match(printed, /3 of 3 runs finished/);
  equal((await repo.run("--approve", file)).code, 0);
  const after = repo.readApproved().questions;
  deepEqual(after.c01, before.c01);
  equal(after.c02.hash === before.c02.hash, false);
  match((await repo.run("--changed")).errors, /Nothing to run/);
  match((await repo.run("--only", "c01")).printed, /3 of 3 runs finished/);
  match((await repo.run("--only", "c01,c09")).errors, /do not exist: c09/);

  repo.change('{ model: "model-z" }');
  const other = await repo.run("--only", "c01");
  const both = await repo.run("--approve", other.file, "--only", "c01");
  equal(both.code, 1);
  match(both.errors, /Use --approve alone/);
  deepEqual(repo.readApproved().questions, after);
  match((await repo.run("--changed")).printed, /6 of 6 runs finished/);
  const replaced = await repo.run("--approve", other.file);
  match(replaced.printed, /Removed, because they came from model-a: c02\nStill without approved results: c02/);
  deepEqual([repo.readApproved().model, Object.keys(repo.readApproved().questions)], ["model-z", ["c01"]]);
});

const TWENTY = Array.from({ length: 20 }, (_, index) => ({ id: `c${index}`, want: "4" }));
const LOSES = (wrong) =>
  `{ trials: 3, budget: 200, task: async ({ id }, { spend }) => { spend(1); const turn = turns[id] = (turns[id] ?? 0) + 1; return (${wrong}) ? "5" : "4"; } }`;

function losingRepo(t) {
  const repo = evalRepo(t, "{ trials: 3 }", TWENTY);
  const file = join(repo.root, FOLDER, "answers.evals.ts");
  return {
    ...repo,
    lose(wrong) {
      repo.change(LOSES(wrong));
      writeFileSync(file, `const turns = {};\n${readFileSync(file, "utf8")}`);
    },
  };
}

test("many small losses fail the command together, once a second run agrees", async (t) => {
  const repo = losingRepo(t);
  await repo.run("--approve", (await repo.run()).file);
  repo.lose("turn % 3 === 0");
  const fallen = await repo.run();
  equal(fallen.code, 1);
  match(
    fallen.printed,
    /^The first run [^\n]+ Questions: 20\. Expected cost: about 60, with 140 of the budget left\.\n/,
  );
  match(fallen.printed, /120 of 120 runs finished, 0 failed\. Spent 120 of 200\./);
  match(fallen.printed, /Worse than approved, 20 of 20 questions:\n- c0: 100% → 67%/);
  match(fallen.printed, /All 20 compared questions: 100% → 67%\nFAILED: the total fell by more than chance explains/);

  const approval = await repo.run("--approve", fallen.file);
  equal(approval.code, 0);
  match(approval.printed, /^WARNING: you approved worse results for 20 of 20 questions:\n- c0: 100% → 67%/);
  match(approval.printed, /All 20 compared questions: 100% → 67%\nThe total fell by more than chance explains/);
});

test("a broken question fails the command even when the total rises, and only that question runs again", async (t) => {
  const repo = losingRepo(t);
  repo.lose("Number(id.slice(1)) % 2 === 1 && turn > 1");
  await repo.run("--approve", (await repo.run()).file);
  repo.lose('id === "c0"');
  const { code, printed } = await repo.run();
  equal(code, 1);
  match(printed, /^The first run [^\n]+ Questions: 1\. Expected cost: about 3, with 140 of the budget left\./);
  match(printed, /63 of 63 runs finished/);
  match(printed, /Worse than approved, 1 of 20 questions:\n- c0: 100% → 0%\nAll 20 compared questions: 67% → 95%/);
  match(printed, /FAILED: passed every trial when approved, but none in two runs: c0\n\n/);
});

test("a small loss passes but is always listed, and a second run can clear a larger one", async (t) => {
  const repo = losingRepo(t);
  await repo.run("--approve", (await repo.run()).file);
  repo.lose('id === "c7" && turn === 1');
  const small = await repo.run();
  equal(small.code, 0, small.printed);
  match(small.printed, /60 of 60 runs finished/);
  match(
    small.printed,
    /Worse than approved, 1 of 20 questions:\n- c7: 100% → 67%\nAll 20 compared questions: 100% → 98%/,
  );

  repo.lose("Number(id.slice(1)) < 5 && turn === 1");
  const lucky = await repo.run();
  equal(lucky.code, 0, lucky.printed);
  match(lucky.printed, /60 of 60 runs finished/);

  repo.lose("Number(id.slice(1)) < 6 && turn === 1");
  const cleared = await repo.run();
  equal(cleared.code, 0, cleared.printed);
  match(cleared.printed, /78 of 78 runs finished/);
  match(cleared.printed, /the second did not confirm it/);

  repo.lose("Number(id.slice(1)) < 8 && turn === 1");
  const large = await repo.run();
  equal(large.code, 1, large.printed);
  match(large.printed, /84 of 84 runs finished[\s\S]*FAILED: the total fell by more than chance explains/);
  match((await repo.run("--approve", large.file)).printed, /The total fell by more than chance explains/);
});

test("an approved result with too few trials counts as not approved, so a new run can replace it", async (t) => {
  const repo = evalRepo(t);
  await repo.run("--approve", (await repo.run()).file);
  const old = repo.readApproved();
  old.questions.c02.trials = 2;
  writeFileSync(repo.approved, json(old));
  const { code, printed, errors, file } = await repo.run("--changed");
  equal(code, 0, errors);
  match(printed, /3 of 3 runs finished[\s\S]*\| c02 \| 3 \| 100% \| – \|/);
  equal((await repo.run("--approve", file)).code, 0);
  deepEqual(
    Object.values(repo.readApproved().questions).map(({ trials }) => trials),
    [3, 3],
  );
});

test("the second run counts towards the spending limit, and what it cut off cannot be approved", async (t) => {
  const repo = losingRepo(t);
  await repo.run("--approve", (await repo.run()).file);
  const before = repo.readApproved();
  repo.change(
    '{ trials: 3, budget: 121, task: async ({ want }, { spend }) => { spend(paid++ < 60 ? 1 : 1.5); return want; }, checks: () => ({ "the number": false }) }',
  );
  const source = join(repo.root, FOLDER, "answers.evals.ts");
  writeFileSync(source, `let paid = 0;\n${readFileSync(source, "utf8")}`);
  const stopped = await repo.run();
  equal(stopped.code, 1);
  match(stopped.printed, /of 120 runs finished, 0 failed\. Spent 12\d(?:\.5)? of 121/);
  match(stopped.printed, /Stopped: [\s\S]*The comparison is not confirmed/);
  await repo.run("--approve", stopped.file);
  equal(repo.readApproved().questions.c19.approvedAt, before.questions.c19.approvedAt);
  equal(repo.readApproved().questions.c19.passRate, 1);
});

test("a second run that the budget cannot cover is not started, and its cost is reported", async (t) => {
  const repo = losingRepo(t);
  await repo.run("--approve", (await repo.run()).file);
  const wrong = 'checks: () => ({ "the number": false })';
  repo.change(`{ budget: 119, ${wrong} }`);
  const short = await repo.run();
  equal(short.code, 1);
  match(short.printed, /60 of 60 runs finished, 0 failed\. Spent 60 of 119/);
  match(short.printed, /NOT CONFIRMED: the total fell by more than chance explains\./);
  match(short.printed, /Questions to repeat: 20\. Expected cost: about 60, with 59 of the budget left\./);
  match(short.printed, /set budget to more than 120 /);
  doesNotMatch(short.printed, /a second run starts now|FAILED|Stopped/);
  equal(repo.calls().at(-1), "returned 60");
  equal((await repo.run("--approve", short.file)).code, 0);

  const one = losingRepo(t);
  await one.run("--approve", (await one.run()).file);
  const costs = (budget) =>
    `{ budget: ${budget}, task: async ({ id, want }, { spend }) => { spend(id === "c0" ? 10 : 1); return id === "c0" ? "5" : want; } }`;
  one.change(costs(116));
  const dear = await one.run();
  equal(dear.code, 1);
  match(dear.printed, /60 of 60 runs finished/);
  match(dear.printed, /NOT CONFIRMED: a question passed every trial when approved, but none now\./);
  match(dear.printed, /Questions to repeat: 1\. Expected cost: about 30, with 29 of the budget left\./);
  one.change(costs(117));
  match((await one.run()).printed, /63 of 63 runs finished, 0 failed\. Spent 117 of 117/);
});

test("the chance of a fall is exact, also for few losses, uneven trials and rounded pass rates", () => {
  const row = (was, wasTrials, now, nowTrials) => ({
    was: { passRate: was, trials: wasTrials },
    now: { passRate: now, trials: nowTrials },
  });
  const losses = (count) => Array.from({ length: 20 }, (_, index) => row(1, 5, index < count ? 0.8 : 1, 5));
  const near = (rows, chance) => equal(Math.abs(chanceOfFall(rows) - chance) < 1e-9, true, `${chanceOfFall(rows)}`);
  near(losses(0), 1);
  near(losses(4), 1 / 16);
  near(losses(6), 1 / 64);
  near([row(1, 3, 0, 3)], 1 / 20);
  near([row(1, 2, 0.5, 4)], 6 / 15);
  near([row(0.67, 3, 0, 3)], 1 / 5);
  near([row(0, 3, 1, 3)], 1);
  deepEqual(
    [4, 5, 6].map((count) => fellBeyondChance(losses(count))),
    [false, false, true],
  );
  equal(fellBeyondChance([]), false);
});

test("a question whose approved rate was rounded is not worse, and does not run again", async (t) => {
  const repo = losingRepo(t);
  repo.lose('id === "c19" && turn === 1');
  await repo.run("--approve", (await repo.run()).file);
  const rounded = repo.readApproved();
  rounded.questions.c19.passRate = 0.67;
  writeFileSync(repo.approved, json(rounded));
  repo.lose("turn === 1");
  const { printed } = await repo.run();
  match(printed, /Questions: 19\. Expected cost: about 57,/);
  doesNotMatch(printed, /- c19: 67%/);
});

test("no paid call starts after the limit, and exactly the budget is allowed", async (t) => {
  const repo = evalRepo(
    t,
    '{ budget: 1, task: async (_q, { spend }) => { spend(2); return "4"; }, judge: async (_q, _a, { spend }) => { log("judge"); spend(5); return 1; } }',
    [CASES[0]],
  );
  equal((await repo.run()).code, 1);
  equal(repo.calls().includes("judge"), false);
  const exact = evalRepo(
    t,
    "{ trials: 3, budget: 0.3, task: async ({ want }, { spend }) => { spend(0.1); return want; } }",
    [CASES[0]],
  );
  const { code, printed, file } = await exact.run();
  equal(code, 0, printed);
  await exact.run("--approve", file);
  exact.change('{ trials: 3, budget: 0.3, task: async (_question, { spend }) => { spend(0.1); return "5"; } }');
  match((await exact.run()).printed, /Expected cost: about 0\.3, with 0 of the budget left/);
});

test("paid answers survive a judge that fails, a stray rejection and a run that is cut short", async (t) => {
  const judge = evalRepo(t, '{ judge: async () => { throw new Error("Judge down"); } }', [CASES[0]]);
  const { file } = await judge.run();
  deepEqual(JSON.parse(readFileSync(file, "utf8")).results[0].answer, "4");

  const stray = await evalRepo(
    t,
    '{ timeLimitMs: 300, task: async ({ id, want }, { spend, signal }) => { spend(1); if (id === "c01") return want; const calls = [wait(5000, 0, { signal }), wait(5000, 0, { signal })]; await calls[0]; await calls[1]; } }',
  ).run();
  equal(stray.code, 1);
  match(stray.printed, /6 of 6 runs finished, 3 failed/);

  const quit = evalRepo(
    t,
    '{ task: async ({ id, want }, { spend }) => { spend(1); if (id === "c02") { await wait(100); process.exit(0); } return want; } }',
  );
  const { code, errors } = await quit.run();
  equal(code, 1);
  match(errors, /The run was cut short\. Results so far: /);
  const [saved] = quit.saved();
  equal(JSON.parse(readFileSync(saved, "utf8")).results.length, 3);
  const approval = await quit.run("--approve", saved);
  match(approval.printed, /Approved 1 questions[\s\S]*Still without approved results: c02/);
});

test("wrong settings and files stop before anything is spent", async (t) => {
  await Promise.all(
    [
      ["{ checks: undefined }", /Set checks to the facts that code can check/],
      ["{ trials: 2 }", /Set trials to a whole number from 3/],
      ["{ budget: undefined }", /Set budget/],
      ["{ budget: 0 }", /Set budget/],
      ['{ model: "" }', /Set model/],
      ['{ model: { id: "a" } }', /Set model/],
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

const PAIR = { id: "j01", question: "c01", good: "4", faulty: "5", fault: "wrong total" };
const PAIRS = [PAIR, { ...PAIR, id: "j02", faulty: "6" }, { ...PAIR, id: "j03", faulty: "4!", fault: "tone" }];
const SCORES =
  'judge: async (_question, answer, { spend }) => { log("judge"); spend(1); return { 4: 0.8, 5: 0.1, 6: 0.2, "4!": 0.8 }[answer] ?? 1; }';

function judgeRepo(t, changes, pairs = PAIRS, kind = "") {
  const repo = evalRepo(t, changes);
  const folder = join(repo.root, FOLDER, "judge");
  mkdirSync(folder);
  writeFileSync(join(folder, `answers${kind}.json`), json({ cases: pairs }));
  const tried = join(folder, kind ? "answers.calibrated.json" : "answers.tried.json");
  return { ...repo, tried, readTried: () => JSON.parse(readFileSync(tried, "utf8")) };
}

test("trying the judge asks only the judge, and counts the faults it caught by kind", async (t) => {
  const repo = judgeRepo(t, `{ judgeSetup: "judge-a, be strict", ${SCORES} }`);
  const missed = await repo.run("--try-judge");
  equal(missed.code, 1, missed.errors);
  match(missed.printed, /3 of 3 tries finished, 0 failed\. Spent 6 of 100\./);
  match(missed.printed, /Faults caught, score:\n- wrong total: 2 of 2 caught\n- tone: 0 of 1 caught\n/);
  match(missed.printed, /Missed:\n- j03, score, tone: good 0\.8, faulty 0\.8\n/);
  deepEqual(repo.calls(), [...Array.from({ length: 6 }, () => "judge"), "returned 0"]);
  deepEqual(repo.readTried().caught.score, { "wrong total": { caught: 2, pairs: 2 }, tone: { caught: 0, pairs: 1 } });
  equal(existsSync(repo.approved), false);

  const good = await judgeRepo(t, `{ judgeSetup: "judge-a", ${SCORES} }`, PAIRS.slice(0, 2)).run("--try-judge");
  equal(good.code, 0, good.errors);
  doesNotMatch(good.printed, /Missed/);
});

test("the counts keep the order of the pairs, whatever finishes first and whatever a fault is called", async (t) => {
  const slow =
    'judge: async (_question, answer, { spend }) => { spend(1); if (answer === "5") await wait(100); return answer === "4" ? 1 : 0; }';
  const pairs = ["constructor", "tone", "__proto__"].map((fault, index) => ({
    ...PAIR,
    id: `j${index}`,
    faulty: `${index + 5}`,
    fault,
  }));
  const { code, printed, errors } = await judgeRepo(t, `{ judgeSetup: "a", ${slow} }`, pairs).run("--try-judge");
  equal(code, 0, errors);
  match(printed, /- constructor: 1 of 1 caught\n- tone: 1 of 1 caught\n- __proto__: 1 of 1 caught\n/);
});

test("a side by side judge catches a fault only when it picks the good answer in both orders", async (t) => {
  const suite = (choice) =>
    `{ judgeSetup: "judge-a", baseline: { model: "model-b", task: async () => "old", judge: async (_question, { first }, { spend }) => { spend(1); return ${choice}; } } }`;
  const right = await judgeRepo(t, suite('first === "4" ? "first" : "second"')).run("--try-judge");
  equal(right.code, 0, right.errors);
  match(right.printed, /Faults caught, side by side:\n- wrong total: 2 of 2 caught\n- tone: 1 of 1 caught/);
  const lazy = await judgeRepo(t, suite('"first"')).run("--try-judge");
  equal(lazy.code, 1);
  match(lazy.printed, /- wrong total: 0 of 2 caught[\s\S]*good first: chose first; good second: chose first/);
});

test("a normal run says when the judge was not tried or has changed, and still runs", async (t) => {
  const suite = (setup) => `{ judgeSetup: ${json(setup)}, ${SCORES} }`;
  const repo = judgeRepo(t, suite("judge-a"));
  const never = await repo.run();
  equal(never.code, 0);
  match(never.printed, /^The judge has not been tried on its known faults yet\./);
  await repo.run("--try-judge");
  doesNotMatch((await repo.run()).printed, /known faults/);
  repo.change(suite("judge-b"));
  const changed = await repo.run();
  equal(changed.code, 0);
  match(changed.printed, /^The judge changed since it was last tried[^\n]+\n\n/);
  for (const file of [repo.tried, repo.tried.replace(".tried", "")]) {
    writeFileSync(file, '{\n  "id": j01\n}\n');
    const unread = await repo.run();
    equal(unread.code, 0, unread.errors);
    match(unread.printed, /^Cannot read [^\n]+Fix or delete that file[^\n]+\n\n/);
  }
  match((await repo.run("--try-judge")).errors, /Cannot read .*answers\.json/);
  repo.change("{}");
  doesNotMatch((await repo.run()).printed, /known faults|Cannot read/);
  doesNotMatch((await evalRepo(t, suite("judge-a")).run()).printed, /known faults/);
});

test("a try that fails or reaches the spending limit is not saved", async (t) => {
  const down = 'judge: async () => { throw new Error("Judge down"); }';
  const failed = judgeRepo(t, `{ judgeSetup: "judge-a", ${down} }`);
  const { code, printed } = await failed.run("--try-judge");
  equal(code, 1);
  match(printed, /- j01, score, failed: Judge down[\s\S]*Not saved/);
  equal(existsSync(failed.tried), false);
  const stopped = judgeRepo(t, `{ budget: 1, judgeSetup: "judge-a", ${SCORES} }`);
  const limit = await stopped.run("--try-judge");
  equal(limit.code, 1);
  match(limit.printed, /Stopped: [\s\S]*Not saved/);
  equal(existsSync(stopped.tried), false);
  const unsaved = judgeRepo(t, `{ judgeSetup: "judge-a", ${SCORES} }`);
  mkdirSync(unsaved.tried);
  const lost = await unsaved.run("--try-judge");
  equal(lost.code, 1);
  match(lost.printed, /- wrong total: 2 of 2 caught/);
});

const LABELS = Array.from({ length: 20 }, (_, index) => ({
  id: `l${index}`,
  question: "c01",
  answer: index / 20,
  pass: index >= 10,
}));
const CALIBRATES = (judge, more = "") =>
  `{ judgeSetup: "judge-a", judgePassMark: 0.5, ${more} judge: async (question, answer, money) => { log(JSON.stringify([question, answer, Object.keys(money).toSorted()])); money.spend(1); if (answer === question.want) return 1; ${judge} } }`;

test("calibrating asks the judge about each labelled answer, without telling it the label", async (t) => {
  const repo = judgeRepo(t, CALIBRATES("return answer;"), LABELS, ".labels");
  match((await repo.run()).printed, /^The judge has not been compared with people's labels yet\./);
  const before = repo.calls().length;
  const good = await repo.run("--calibrate-judge");
  equal(good.code, 0, good.errors);
  match(good.printed, /20 of 20 labels judged, 0 failed\. Spent 20 of 100\./);
  match(good.printed, /Agreed with people on 10 of 10 failures and 10 of 10 passes\.\n\nThe judge agrees/);
  const calls = repo.calls().slice(before, -1);
  deepEqual(calls.toSorted(), LABELS.map(({ answer }) => json([CASES[0], answer, ["signal", "spend"]])).toSorted());
  await repo.run("--approve", (await repo.run()).file);
  initRepo(repo.root);
  const evalProblems = () => appTestProblems(repo.root).filter((problem) => problem.includes("evals"));
  deepEqual(evalProblems(), []);
  doesNotMatch((await repo.run()).printed, /people's labels/);

  const changed = /^The judge changed since it was last compared with people's labels\./;
  repo.change(CALIBRATES("return answer;").replace("judge-a", "judge-b"));
  match((await repo.run()).printed, changed);
  repo.change(CALIBRATES("return answer < 0.3 ? 0 : answer;").replace("0.5,", "0.3,"));
  match((await repo.run()).printed, changed);
  const lenient = await repo.run("--calibrate-judge");
  equal(lenient.code, 1);
  match(lenient.printed, /on 6 of 10 failures and 10 of 10 passes\./);
  match(lenient.printed, /Too lenient, a person failed these:\n- l6: score 0\.3\n[\s\S]*FAILED: .* at least 80%/);
  match(evalProblems().join(), /Improve the judge, then run evals:answers --calibrate-judge/);
  repo.change(CALIBRATES("return Math.max(0, answer - 0.22);"));
  const strict = await repo.run("--calibrate-judge");
  equal(strict.code, 1);
  match(strict.printed, /on 10 of 10 failures and 5 of 10 passes\./);
  match(strict.printed, /Too strict, a person passed these:\n- l10: score/);
});

test("a calibration holds when the suite changes its questions, and when a label says why it failed", async (t) => {
  const people = LABELS.map((label) => ({ ...label, failure: "wrong total" }));
  const parse = "parse: (item) => Object.assign(item, { seen: true }),";
  const repo = judgeRepo(t, CALIBRATES("return answer;", parse), people, ".labels");
  const { code, printed } = await repo.run("--calibrate-judge");
  equal(code, 0, printed);
  initRepo(repo.root);
  doesNotMatch(appTestProblems(repo.root).join(), /calibrat/);
});

test("an unfinished calibration is not saved, and wrong settings stop before anything is spent", async (t) => {
  const down = judgeRepo(t, CALIBRATES('throw new Error("Judge down");'), LABELS, ".labels");
  const failed = await down.run("--calibrate-judge");
  equal(failed.code, 1);
  match(failed.printed, /- l0, failed: Judge down[\s\S]*Not saved/);
  const short = judgeRepo(t, CALIBRATES("return answer;", "budget: 5,"), LABELS, ".labels");
  match((await short.run("--calibrate-judge")).printed, /Stopped: [\s\S]*Not saved/);
  for (const repo of [down, short]) equal(existsSync(repo.tried), false);
  const good = CALIBRATES("return answer;");
  await Promise.all(
    [
      ["{}", LABELS, /needs judge, which scores one answer/],
      [good.replace('judgeSetup: "judge-a",', ""), LABELS, /Set judgeSetup/],
      [good.replace("judgePassMark: 0.5,", ""), LABELS, /Set judgePassMark/],
      [good.replace("0.5,", "0,"), LABELS, /Set judgePassMark/],
      [good, LABELS.slice(1), /Label at least 20 answers/],
    ].map(async ([changes, people, reason]) => {
      const repo = judgeRepo(t, changes, people, ".labels");
      match((await repo.run("--calibrate-judge")).errors, reason);
      deepEqual(repo.calls(), []);
    }),
  );
  match((await evalRepo(t, good).run("--calibrate-judge")).errors, /Add .*answers\.labels\.json with answers/);
  match((await down.run("--calibrate-judge", "--try-judge")).errors, /alone/);
});

test("a held-out set that got worse says not to fix its questions", async (t) => {
  const repo = evalRepo(t, "{}", [...CASES, { id: "c03", want: "8" }, { id: "c04", want: "9" }]);
  const at = (name) => join(repo.root, FOLDER, name);
  for (const [from, to] of [
    ["answers.evals.ts", "answers-held-out.evals.ts"],
    ["questions/answers.json", "questions/answers-held-out.json"],
  ])
    renameSync(at(from), at(to));
  const run = (...args) =>
    spawnSync(process.execPath, ["src/lib/evals/answers-held-out.evals.ts", ...args], {
      cwd: join(repo.root, "apps/api"),
      encoding: "utf8",
    }).stdout;
  const first = run();
  doesNotMatch(first, /held out/);
  run("--approve", /Results: (.+)/.exec(first)[1]);
  const file = at("answers-held-out.evals.ts");
  const source = readFileSync(file, "utf8");
  const answering = (check) => writeFileSync(file, source.replace("answer === want", check));
  answering("(globalThis.asked = (globalThis.asked ?? 0) + 1) > 1");
  const unlucky = run();
  match(unlucky, /This set is held out, so change nothing to fix one question of it\./);
  doesNotMatch(unlucky, /Name the kind of mistake/);
  answering('answer === want && answer !== "7"');
  const advice = /This set is held out, .*\nName the kind of mistake, add questions of that kind to answers, and work/;
  match(run(), advice);
  answering("((globalThis.asked ??= {})[want] = (globalThis.asked[want] ?? 0) + 1) % 3 === 1");
  const lower = run();
  match(lower, advice);
  doesNotMatch(lower, /passed every trial when approved/);
});

test("wrong judge settings and pairs stop before anything is spent", async (t) => {
  const suite = `{ judgeSetup: "judge-a", ${SCORES} }`;
  await Promise.all(
    [
      ["{}", PAIRS, /this eval has none/],
      [`{ ${SCORES} }`, PAIRS, /Set judgeSetup to the judge's model and instructions/],
      [`{ judgeSetup: "", ${SCORES} }`, PAIRS, /Set judgeSetup/],
      [suite, [PAIR, PAIR], /used more than once: j01/],
      [suite, [{ ...PAIR, question: "c09" }], /Set "question" of j01/],
      [suite, [{ ...PAIR, good: undefined }], /Give j01 a "good" and a "faulty" answer/],
      [suite, [{ ...PAIR, good: "5" }], /two answers of j01 different/],
      [suite, [{ ...PAIR, fault: " " }], /Set "fault" of j01/],
    ].map(async ([changes, pairs, reason]) => {
      const repo = judgeRepo(t, changes, pairs);
      const { code, errors } = await repo.run("--try-judge");
      equal(code, 1);
      match(errors, reason);
      deepEqual(repo.calls(), []);
    }),
  );
  match((await evalRepo(t, suite).run("--try-judge")).errors, /Add .*judge\/answers\.json with answers/);
  match((await judgeRepo(t, suite).run("--try-judge", "--changed")).errors, /Use --try-judge alone/);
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
      '  judgeSetup: "judge-a, be strict",',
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
