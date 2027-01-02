import { spawn } from "node:child_process";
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

test("a run that nobody agreed to pay for does not start", async () => {
  expect.hasAssertions();
  const { code, errors } = await evalRepo(
    "{ task: async () => { console.log('asked'); } }",
  ).run("free");
  expect(code).toBe(1);
  expect(errors).toMatch(/costs money, up to .*--spend/u);
});
