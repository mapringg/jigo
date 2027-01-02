import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { text } from "node:stream/consumers";

import { expect, test } from "vitest";

import { chanceOfFall, fellBeyondChance } from "../../tools/evals/compare.ts";
import { tree } from "../tree.ts";

const JIGO = path.join(import.meta.dirname, "../..");
const FOLDER = "apps/api/src/lib/evals";
const FIRST = { id: "c01", want: "4" };
const SECOND = { id: "c02", want: "7" };
const CASES = [FIRST, SECOND];
type Rows = readonly {
  readonly id: string;
  readonly want: string;
  readonly note?: string;
}[];
const json = (value: unknown) => JSON.stringify(value);

const trialsOf = ({
  questions,
}: {
  questions: Record<string, { trials: number }>;
}) => Object.values(questions).map(({ trials }) => trials);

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

function evalRepo(changes = "{}", cases: Rows = CASES) {
  const root = tree({
    "package.json": json({ scripts: { test: "pnpm -r test" } }),
    ".gitignore": "node_modules\ncalls.log\n",
    "apps/api/package.json": json({
      scripts: { "evals:answers": "node src/lib/evals/answers.evals.ts" },
    }),
    [`${FOLDER}/answers.evals.ts`]: SUITE.replace("CHANGES", () => changes),
    [`${FOLDER}/questions/answers.json`]: json({ cases }),
  });
  const cwd = path.join(root, "apps/api");
  mkdirSync(path.join(cwd, "node_modules/@mapringg"), { recursive: true });
  symlinkSync(JIGO, path.join(cwd, "node_modules/@mapringg/jigo"));
  const approved = path.join(root, FOLDER, "approved/answers.json");
  async function run(...args: string[]) {
    const isFree = args.includes("--approve") || args.includes("free");
    const child = spawn(
      process.execPath,
      [
        "src/lib/evals/answers.evals.ts",
        ...(isFree ? [] : ["--spend"]),
        ...args.filter((arg) => arg !== "free"),
      ],
      { cwd, timeout: 30_000 },
    );
    const [printed, errors] = await Promise.all([
      text(child.stdout),
      text(child.stderr),
      once(child, "close"),
    ]);
    const { file = "" } = /Results: (?<file>.+)/u.exec(printed)?.groups ?? {};
    return { code: child.exitCode, printed, errors, file };
  }
  return {
    root,
    approved,
    change: (now: string) =>
      writeFileSync(
        path.join(root, FOLDER, "answers.evals.ts"),
        SUITE.replace("CHANGES", () => now),
      ),
    ask: (now: Rows) =>
      writeFileSync(
        path.join(root, FOLDER, "questions/answers.json"),
        json({ cases: now }),
      ),
    readApproved: () => JSON.parse(readFileSync(approved, "utf8")),
    calls: () =>
      existsSync(path.join(cwd, "calls.log"))
        ? readFileSync(path.join(cwd, "calls.log"), "utf8").trim().split("\n")
        : [],
    saved: () =>
      readdirSync(path.join(cwd, "node_modules/.evals")).map((name) =>
        path.join(cwd, "node_modules/.evals", name),
      ),
    run,
    async runAndApprove() {
      const { file } = await run();
      return run("--approve", file);
    },
  };
}

test("each question runs several times, and approving is a separate step", async () => {
  expect.hasAssertions();
  const repo = evalRepo();
  const { code, printed, file } = await repo.run();
  expect(code, printed).toBe(0);
  expect(printed).toMatch(/6 of 6 runs finished, 0 failed\. Spent 6 of 100\./u);
  expect(printed).toMatch(/\| c01 \| 3 \| 100% \| – \|/u);
  expect(existsSync(repo.approved)).toBe(false);
  expect(repo.calls()).toHaveLength(7);
  expect(repo.calls().at(-1)).toBe("returned 6");

  const approval = await repo.run("--approve", file);
  expect(approval.code, approval.errors).toBe(0);
  expect(approval.printed).toMatch(/- c01: new → 100%/u);
  expect(repo.calls()).toHaveLength(8);
  const { name, model, questions } = repo.readApproved();
  expect([name, model, Object.keys(questions)]).toStrictEqual([
    "answers",
    "model-a",
    ["c01", "c02"],
  ]);
  expect([questions.c01.passRate, questions.c01.trials]).toStrictEqual([1, 3]);
});

test("every way a trial can fail counts as a loss and fails the command", async () => {
  expect.hasAssertions();
  const late =
    "timeLimitMs: 300, task: async (_question, { spend, signal }) => { spend(1);";
  const cases: [changes: string, reason: RegExp][] = [
    [
      '{ task: async () => { throw new Error("Refused"); } }',
      /failed: Refused/u,
    ],
    [
      "{ task: () => { throw Object.assign(new Error('x'), { message: undefined }); } }",
      /It crashed/u,
    ],
    [
      `{ ${late} await wait(3000, 0, { signal }); return "4"; } }`,
      /did not finish in time/u,
    ],
    [
      `{ ${late} await never(); } }`,
      /did not finish in time[\s\S]*ignored the signal to stop/u,
    ],
    [
      `{ ${late} const end = performance.now() + 400; while (performance.now() < end); return "4"; } }`,
      /did not finish in time/u,
    ],
    ...["undefined", "null", '""', String.raw`" \n"`].map(
      (answer): [string, RegExp] => [
        `{ task: async (_question, { spend }) => { spend(1); return ${answer}; } }`,
        /gave no answer/u,
      ],
    ),
    ["{ task: async ({ want }) => want }", /The task reported no cost/u],
    [
      "{ task: async ({ want }, { spend }) => { spend(NaN); return want; } }",
      /spend\(\) got NaN/u,
    ],
    ["{ checks: () => ({}) }", /No check in code covers this question/u],
    ["{ checks: () => ({ fact: 1 }) }", /gave 1, not true or false/u],
    [
      '{ judge: async () => { throw new Error("Judge down"); } }',
      /failed: Judge down/u,
    ],
    ["{ judge: async () => 1 }", /The judge reported no cost/u],
    [
      "{ judge: async (_question, _answer, { spend }) => { spend(1); return 7; } }",
      /The judge gave 7/u,
    ],
  ];
  await Promise.all(
    cases.map(async ([changes, reason]) => {
      const repo = evalRepo(changes, [FIRST]);
      const { code, printed, errors, file } = await repo.run();
      expect(code, changes + printed + errors).toBe(1);
      expect(printed, changes).toMatch(reason);
      expect(printed).toMatch(/3 of 3 runs finished, 3 failed/u);
      expect(printed).toMatch(/\| c01 \| 3 \| 0% \|/u);
      const approval = await repo.run("--approve", file);
      expect(approval.code).toBe(1);
      expect(approval.errors).toMatch(
        /no question that finished every trial without a failure/u,
      );
    }),
  );
  const quit = await evalRepo("{ task: async () => process.exit(0) }").run();
  expect(quit.code).toBe(1);
});

test("a wrong answer lowers the pass rate but is not a failure", async () => {
  expect.hasAssertions();
  const repo = evalRepo(
    '{ checks: ({ id }) => ({ "the number": id === "c01", unit: true }) }',
  );
  const { code, printed, file } = await repo.run();
  expect(code, printed).toBe(0);
  expect(printed).toMatch(/- c02, trial 1, wrong: the number\n/u);
  expect(printed).toMatch(/\| c02 \| 3 \| 0% \|/u);
  await expect(repo.run("--approve", file)).resolves.toHaveProperty("code", 0);
  expect(repo.readApproved().questions.c02.passRate).toBe(0);
});

test("the spending limit stops the run, and unfinished questions cannot be approved", async () => {
  expect.hasAssertions();
  const many = Array.from({ length: 20 }, (_, index) => ({
    id: `c${index}`,
    want: "4",
  }));
  const repo = evalRepo("{ budget: 10 }", many);
  const { code, printed, file } = await repo.run();
  expect(code).toBe(1);
  expect(printed).toMatch(/Stopped: the run went over its spending limit/u);
  const started = repo
    .calls()
    .filter((line) => !line.startsWith("returned")).length;
  expect(started >= 11 && started <= 15, `${started} calls`).toBe(true);
  const approval = await repo.run("--approve", file);
  expect(approval.code, approval.errors).toBe(0);
  expect(approval.printed).toMatch(/Still without approved results: .*c19/u);
  expect(trialsOf(repo.readApproved()).every((trials) => trials === 3)).toBe(
    true,
  );

  const stuck = await evalRepo(
    "{ budget: 1, task: async (_q, { spend }) => { spend(1); await never(); } }",
  ).run();
  expect(stuck.code).toBe(1);
  expect(stuck.printed).toMatch(/Stopped: [\s\S]*ignored the signal to stop/u);
});

const baseline = (judge: string) =>
  `{ budget: 1000, baseline: { model: "model-b", task: async (_question, { spend }) => { spend(1); return "old"; }, judge: async (_question, pair, { spend }) => { spend(1); ${judge} } } }`;

test("a baseline is judged blind beside the new version, and only the new version is approved", async () => {
  expect.hasAssertions();
  const repo = evalRepo(
    baseline(
      'log("first " + (pair.first === "old")); return pair.first === "old" ? "second" : "first";',
    ),
    Array.from({ length: 20 }, (_, index) => ({ id: `c${index}`, want: "4" })),
  );
  const { code, printed, file } = await repo.run();
  expect(code, printed).toBe(0);
  expect(printed).toMatch(/model-a against model-b/u);
  expect(printed).toMatch(
    /\| All \| 60 \| 100% \| – \| 0% \| 60 \| 0 \| 0 \|/u,
  );
  expect(
    new Set(repo.calls().filter((line) => line.startsWith("first"))).size,
    "the order changes",
  ).toBe(2);
  await expect(repo.run("--approve", file)).resolves.toHaveProperty("code", 0);
  expect([
    repo.readApproved().model,
    repo.readApproved().questions.c0.preferred,
  ]).toStrictEqual(["model-a", 1]);

  const same = await evalRepo(baseline('return "same";')).run();
  expect(same.printed).toMatch(
    /\| All \| 6 \| 100% \| – \| 0% \| 0 \| 6 \| 0 \|/u,
  );
  const odd = await evalRepo(baseline('return "both";')).run();
  expect(odd.code).toBe(1);
  expect(odd.printed).toMatch(
    /The judge gave both, not first, second or same/u,
  );
});

test("a broken question fails the command only when a second run agrees", async () => {
  expect.hasAssertions();
  const repo = evalRepo();
  await repo.runAndApprove();
  repo.change(
    '{ task: async (_question, { spend }) => { spend(1); return "4"; } }',
  );
  const worse = await repo.run();
  expect(worse.code).toBe(1);
  expect(worse.printed).toMatch(/9 of 9 runs finished, 0 failed/u);
  expect(worse.printed).toMatch(
    /Worse than approved, 1 of 2 questions:\n- c02: 100% → 0%\nAll 2 compared questions: 100% → 50%\n/u,
  );
  expect(worse.printed).toMatch(
    /FAILED: passed every trial when approved, but none in two runs: c02\n/u,
  );

  repo.change(
    '{ task: async ({ id, want }, { spend }) => { spend(1); log("again " + id); return id === "c02" && repeats++ < 3 ? "4" : want; } }',
  );
  const source = path.join(repo.root, FOLDER, "answers.evals.ts");
  writeFileSync(source, `let repeats = 0;\n${readFileSync(source, "utf8")}`);
  const unlucky = await repo.run();
  expect(unlucky.code, unlucky.printed).toBe(0);
  expect(unlucky.printed).not.toMatch(/FAILED/u);
  expect(unlucky.printed).toMatch(
    /- c02: 100% → 50%[\s\S]*the second did not confirm it/u,
  );
  expect(unlucky.printed).toMatch(/\| c02 \| 6 \| 50% \| 100% \|/u);
});

test("an edited question runs and is approved alone", async () => {
  expect.hasAssertions();
  const repo = evalRepo();
  await repo.runAndApprove();
  const before = repo.readApproved().questions;
  repo.ask([FIRST, { ...SECOND, note: "edited" }]);
  const { printed, file } = await repo.run("--changed");
  expect(printed).toMatch(/3 of 3 runs finished/u);
  await expect(repo.run("--approve", file)).resolves.toHaveProperty("code", 0);
  const after = repo.readApproved().questions;
  expect(after.c01).toStrictEqual(before.c01);
  expect(after.c02.hash).not.toBe(before.c02.hash);
  await expect(repo.run("--changed")).resolves.toHaveProperty(
    "errors",
    expect.stringMatching(/Nothing to run/u),
  );
  await expect(repo.run("--only", "c01")).resolves.toHaveProperty(
    "printed",
    expect.stringMatching(/3 of 3 runs finished/u),
  );
  await expect(repo.run("--only", "c01,c09")).resolves.toHaveProperty(
    "errors",
    expect.stringMatching(/do not exist: c09/u),
  );

  repo.change('{ model: "model-z" }');
  const other = await repo.run("--only", "c01");
  const both = await repo.run("--approve", other.file, "--only", "c01");
  expect(both.code).toBe(1);
  expect(both.errors).toMatch(/Use --approve alone/u);
  expect(repo.readApproved().questions).toStrictEqual(after);
  await expect(repo.run("--changed")).resolves.toHaveProperty(
    "printed",
    expect.stringMatching(/6 of 6 runs finished/u),
  );
  const replaced = await repo.run("--approve", other.file);
  expect(replaced.printed).toMatch(
    /Removed, because they came from model-a: c02\nStill without approved results: c02/u,
  );
  expect([
    repo.readApproved().model,
    Object.keys(repo.readApproved().questions),
  ]).toStrictEqual(["model-z", ["c01"]]);
});

const TWENTY = Array.from({ length: 20 }, (_, index) => ({
  id: `c${index}`,
  want: "4",
}));
const losingWhen = (wrong: string) =>
  `{ trials: 3, budget: 200, task: async ({ id }, { spend }) => { spend(1); const turn = turns[id] = (turns[id] ?? 0) + 1; return (${wrong}) ? "5" : "4"; } }`;

function losingRepo() {
  const repo = evalRepo("{ trials: 3 }", TWENTY);
  const file = path.join(repo.root, FOLDER, "answers.evals.ts");
  return {
    ...repo,
    lose(wrong: string) {
      repo.change(losingWhen(wrong));
      writeFileSync(file, `const turns = {};\n${readFileSync(file, "utf8")}`);
    },
  };
}

test("many small losses fail the command together, once a second run agrees", async () => {
  expect.hasAssertions();
  const repo = losingRepo();
  await repo.runAndApprove();
  repo.lose("turn % 3 === 0");
  const fallen = await repo.run();
  expect(fallen.code).toBe(1);
  expect(fallen.printed).toMatch(
    /^The first run [^\n]+ Questions: 20\. Expected cost: about 60, with 140 of the budget left\.\n/u,
  );
  expect(fallen.printed).toMatch(
    /120 of 120 runs finished, 0 failed\. Spent 120 of 200\./u,
  );
  expect(fallen.printed).toMatch(
    /Worse than approved, 20 of 20 questions:\n- c0: 100% → 67%/u,
  );
  expect(fallen.printed).toMatch(
    /All 20 compared questions: 100% → 67%\nFAILED: the total fell by more than chance explains/u,
  );

  const approval = await repo.run("--approve", fallen.file);
  expect(approval.code).toBe(0);
  expect(approval.printed).toMatch(
    /^WARNING: you approved worse results for 20 of 20 questions:\n- c0: 100% → 67%/u,
  );
  expect(approval.printed).toMatch(
    /All 20 compared questions: 100% → 67%\nThe total fell by more than chance explains/u,
  );
});

test("a broken question fails the command even when the total rises, and only that question runs again", async () => {
  expect.hasAssertions();
  const repo = losingRepo();
  repo.lose("Number(id.slice(1)) % 2 === 1 && turn > 1");
  await repo.runAndApprove();
  repo.lose('id === "c0"');
  const { code, printed } = await repo.run();
  expect(code).toBe(1);
  expect(printed).toMatch(
    /^The first run [^\n]+ Questions: 1\. Expected cost: about 3, with 140 of the budget left\./u,
  );
  expect(printed).toMatch(/63 of 63 runs finished/u);
  expect(printed).toMatch(
    /Worse than approved, 1 of 20 questions:\n- c0: 100% → 0%\nAll 20 compared questions: 67% → 95%/u,
  );
  expect(printed).toMatch(
    /FAILED: passed every trial when approved, but none in two runs: c0\n\n/u,
  );
});

test("a small loss passes but is always listed, and a second run can clear a larger one", async () => {
  expect.hasAssertions();
  const repo = losingRepo();
  await repo.runAndApprove();
  repo.lose('id === "c7" && turn === 1');
  const small = await repo.run();
  expect(small.code, small.printed).toBe(0);
  expect(small.printed).toMatch(/60 of 60 runs finished/u);
  expect(small.printed).toMatch(
    /Worse than approved, 1 of 20 questions:\n- c7: 100% → 67%\nAll 20 compared questions: 100% → 98%/u,
  );

  repo.lose("Number(id.slice(1)) < 5 && turn === 1");
  const lucky = await repo.run();
  expect(lucky.code, lucky.printed).toBe(0);
  expect(lucky.printed).toMatch(/60 of 60 runs finished/u);

  repo.lose("Number(id.slice(1)) < 6 && turn === 1");
  const cleared = await repo.run();
  expect(cleared.code, cleared.printed).toBe(0);
  expect(cleared.printed).toMatch(/78 of 78 runs finished/u);
  expect(cleared.printed).toMatch(/the second did not confirm it/u);

  repo.lose("Number(id.slice(1)) < 8 && turn === 1");
  const large = await repo.run();
  expect(large.code, large.printed).toBe(1);
  expect(large.printed).toMatch(
    /84 of 84 runs finished[\s\S]*FAILED: the total fell by more than chance explains/u,
  );
  await expect(repo.run("--approve", large.file)).resolves.toHaveProperty(
    "printed",
    expect.stringMatching(/The total fell by more than chance explains/u),
  );
});

test("an approved result with too few trials counts as not approved, so a new run can replace it", async () => {
  expect.hasAssertions();
  const repo = evalRepo();
  await repo.runAndApprove();
  const old = repo.readApproved();
  old.questions.c02.trials = 2;
  writeFileSync(repo.approved, json(old));
  const { code, printed, errors, file } = await repo.run("--changed");
  expect(code, errors).toBe(0);
  expect(printed).toMatch(
    /3 of 3 runs finished[\s\S]*\| c02 \| 3 \| 100% \| – \|/u,
  );
  await expect(repo.run("--approve", file)).resolves.toHaveProperty("code", 0);
  expect(trialsOf(repo.readApproved())).toStrictEqual([3, 3]);
});

test("the second run counts towards the spending limit, and what it cut off cannot be approved", async () => {
  expect.hasAssertions();
  const repo = losingRepo();
  await repo.runAndApprove();
  const before = repo.readApproved();
  repo.change(
    '{ trials: 3, budget: 121, task: async ({ want }, { spend }) => { spend(paid++ < 60 ? 1 : 1.5); return want; }, checks: () => ({ "the number": false }) }',
  );
  const source = path.join(repo.root, FOLDER, "answers.evals.ts");
  writeFileSync(source, `let paid = 0;\n${readFileSync(source, "utf8")}`);
  const stopped = await repo.run();
  expect(stopped.code).toBe(1);
  expect(stopped.printed).toMatch(
    /of 120 runs finished, 0 failed\. Spent 12\d(?:\.5)? of 121/u,
  );
  expect(stopped.printed).toMatch(
    /Stopped: [\s\S]*The comparison is not confirmed/u,
  );
  await repo.run("--approve", stopped.file);
  expect(repo.readApproved().questions.c19.approvedAt).toBe(
    before.questions.c19.approvedAt,
  );
  expect(repo.readApproved().questions.c19.passRate).toBe(1);
});

const costs = (budget: number) =>
  `{ budget: ${budget}, task: async ({ id, want }, { spend }) => { spend(id === "c0" ? 10 : 1); return id === "c0" ? "5" : want; } }`;

test("a second run that the budget cannot cover is not started, and its cost is reported", async () => {
  expect.hasAssertions();
  const repo = losingRepo();
  await repo.runAndApprove();
  const wrong = 'checks: () => ({ "the number": false })';
  repo.change(`{ budget: 119, ${wrong} }`);
  const short = await repo.run();
  expect(short.code).toBe(1);
  expect(short.printed).toMatch(
    /60 of 60 runs finished, 0 failed\. Spent 60 of 119/u,
  );
  expect(short.printed).toMatch(
    /NOT CONFIRMED: the total fell by more than chance explains\./u,
  );
  expect(short.printed).toMatch(
    /Questions to repeat: 20\. Expected cost: about 60, with 59 of the budget left\./u,
  );
  expect(short.printed).toMatch(/set budget to more than 120 /u);
  expect(short.printed).not.toMatch(/a second run starts now|FAILED|Stopped/u);
  expect(repo.calls().at(-1)).toBe("returned 60");
  await expect(repo.run("--approve", short.file)).resolves.toHaveProperty(
    "code",
    0,
  );

  const one = losingRepo();
  await one.runAndApprove();
  one.change(costs(116));
  const dear = await one.run();
  expect(dear.code).toBe(1);
  expect(dear.printed).toMatch(/60 of 60 runs finished/u);
  expect(dear.printed).toMatch(
    /NOT CONFIRMED: a question passed every trial when approved, but none now\./u,
  );
  expect(dear.printed).toMatch(
    /Questions to repeat: 1\. Expected cost: about 30, with 29 of the budget left\./u,
  );
  one.change(costs(117));
  await expect(one.run()).resolves.toHaveProperty(
    "printed",
    expect.stringMatching(
      /63 of 63 runs finished, 0 failed\. Spent 117 of 117/u,
    ),
  );
});

type Side = readonly [passRate: number, trials: number];
const row = (was: Side, now: Side) => ({
  was: { passRate: was[0], trials: was[1] },
  now: { passRate: now[0], trials: now[1] },
});
const losses = (count: number) =>
  Array.from({ length: 20 }, (_, index) =>
    row([1, 5], [index < count ? 0.8 : 1, 5]),
  );

test("the chance of a fall is exact, also for few losses, uneven trials and rounded pass rates", () => {
  expect.hasAssertions();
  for (const [rows, chance] of [
    [losses(0), 1],
    [losses(4), 1 / 16],
    [losses(6), 1 / 64],
    [[row([1, 3], [0, 3])], 1 / 20],
    [[row([1, 2], [0.5, 4])], 6 / 15],
    [[row([0.67, 3], [0, 3])], 1 / 5],
    [[row([0, 3], [1, 3])], 1],
  ] as const) {
    const found = chanceOfFall(rows);
    expect(Math.abs(found - chance), String(found)).toBeLessThan(1e-9);
  }
  expect(
    [4, 5, 6].map((count) => fellBeyondChance(losses(count))),
  ).toStrictEqual([false, false, true]);
  expect(fellBeyondChance([])).toBe(false);
});

test("a question whose approved rate was rounded is not worse, and does not run again", async () => {
  expect.hasAssertions();
  const repo = losingRepo();
  repo.lose('id === "c19" && turn === 1');
  await repo.runAndApprove();
  const rounded = repo.readApproved();
  rounded.questions.c19.passRate = 0.67;
  writeFileSync(repo.approved, json(rounded));
  repo.lose("turn === 1");
  const { printed } = await repo.run();
  expect(printed).toMatch(/Questions: 19\. Expected cost: about 57,/u);
  expect(printed).not.toMatch(/- c19: 67%/u);
});

test("no paid call starts after the limit, and exactly the budget is allowed", async () => {
  expect.hasAssertions();
  const repo = evalRepo(
    '{ budget: 1, task: async (_q, { spend }) => { spend(2); return "4"; }, judge: async (_q, _a, { spend }) => { log("judge"); spend(5); return 1; } }',
    [FIRST],
  );
  await expect(repo.run()).resolves.toHaveProperty("code", 1);
  expect(repo.calls()).not.toContain("judge");
  const exact = evalRepo(
    "{ trials: 3, budget: 0.3, task: async ({ want }, { spend }) => { spend(0.1); return want; } }",
    [FIRST],
  );
  const { code, printed, file } = await exact.run();
  expect(code, printed).toBe(0);
  await exact.run("--approve", file);
  exact.change(
    '{ trials: 3, budget: 0.3, task: async (_question, { spend }) => { spend(0.1); return "5"; } }',
  );
  await expect(exact.run()).resolves.toHaveProperty(
    "printed",
    expect.stringMatching(
      /Expected cost: about 0\.3, with 0 of the budget left/u,
    ),
  );
});

test("paid answers survive a judge that fails, a stray rejection and a run that is cut short", async () => {
  expect.hasAssertions();
  const judge = evalRepo(
    '{ judge: async () => { throw new Error("Judge down"); } }',
    [FIRST],
  );
  const { file } = await judge.run();
  expect(JSON.parse(readFileSync(file, "utf8")).results[0].answer).toBe("4");

  const stray = await evalRepo(
    '{ timeLimitMs: 300, task: async ({ id, want }, { spend, signal }) => { spend(1); if (id === "c01") return want; const calls = [wait(5000, 0, { signal }), wait(5000, 0, { signal })]; await calls[0]; await calls[1]; } }',
  ).run();
  expect(stray.code).toBe(1);
  expect(stray.printed).toMatch(/6 of 6 runs finished, 3 failed/u);

  const quit = evalRepo(
    '{ task: async ({ id, want }, { spend }) => { spend(1); if (id === "c02") { await wait(100); process.exit(0); } return want; } }',
  );
  const { code, errors } = await quit.run();
  expect(code).toBe(1);
  expect(errors).toMatch(/The run was cut short\. Results so far: /u);
  const [saved = ""] = quit.saved();
  expect(JSON.parse(readFileSync(saved, "utf8")).results).toHaveLength(3);
  const approval = await quit.run("--approve", saved);
  expect(approval.printed).toMatch(
    /Approved 1 questions[\s\S]*Still without approved results: c02/u,
  );
});

test("wrong settings and files stop before anything is spent", async () => {
  expect.hasAssertions();
  const cases = [
    ["{ checks: undefined }", /Set checks to the facts that code can check/u],
    ["{ trials: 2 }", /Set trials to a whole number from 3/u],
    ["{ budget: undefined }", /Set budget/u],
    ["{ budget: 0 }", /Set budget/u],
    ['{ model: "" }', /Set model/u],
    ['{ model: { id: "a" } }', /Set model/u],
    ["{ timeLimitMs: 2 ** 31 }", /Set timeLimitMs/u],
  ] as const;
  await Promise.all(
    cases.map(async ([changes, reason]) => {
      const repo = evalRepo(changes);
      const { code, errors } = await repo.run();
      expect(code).toBe(1);
      expect(errors).toMatch(reason);
      expect(repo.calls()).toStrictEqual([]);
    }),
  );
  const repeated = evalRepo("{}", [FIRST, FIRST]);
  await expect(repeated.run()).resolves.toHaveProperty(
    "errors",
    expect.stringMatching(/used more than once: c01/u),
  );
  await expect(
    repeated.run("--approve", "missing.json"),
  ).resolves.toHaveProperty(
    "errors",
    expect.stringMatching(/missing\.json does not exist/u),
  );
  expect(repeated.calls()).toStrictEqual([]);
});

test("the types accept a real suite and refuse a wrong answer type", () => {
  expect.hasAssertions();
  const root = tree({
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
      extends: path.join(JIGO, "config/tsconfig.json"),
      compilerOptions: {
        types: [path.join(JIGO, "node_modules/bun-types")],
        noEmit: true,
        paths: {
          "@mapringg/jigo/evals": [path.join(JIGO, "tools/evals/evals.ts")],
        },
      },
      include: ["*.ts"],
    }),
  });
  const { stdout, stderr, status } = spawnSync(
    process.execPath,
    ["--bun", path.join(JIGO, "node_modules/.bin/tsc"), "-p", root],
    {
      encoding: "utf8",
    },
  );
  expect(status, stdout + stderr).toBe(0);
});

test("a run that nobody agreed to pay for does not start", async () => {
  expect.hasAssertions();
  const { code, errors } = await evalRepo(
    "{ task: async () => { console.log('asked'); } }",
  ).run("free");
  expect(code).toBe(1);
  expect(errors).toMatch(/costs money, up to .*--spend/u);
});
