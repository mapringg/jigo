import { deepEqual, equal, match } from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";

import { appTestProblems } from "../core/app-tests.mjs";
import { initRepo } from "./git.mjs";
import { tree } from "./tree.mjs";

const json = (value) => JSON.stringify(value);
const hash = (question) => createHash("sha256").update(json(question)).digest("hex");
const FOLDER = "apps/api/src/lib/evals";
const START = `${FOLDER}/answers.evals.ts`;
const QUESTIONS = `${FOLDER}/questions/answers.json`;
const APPROVED = `${FOLDER}/approved/answers.json`;
const MANIFEST = "apps/api/package.json";
const COMMAND = "node src/lib/evals/answers.evals.ts";
const NOT_A_TEST = "an eval is a plain Node script, not a test.";
const cases = [
  { id: "c01", question: "How many?" },
  { id: "c02", question: "Why?" },
];
const result = (question, changes) => ({
  hash: hash(question),
  passRate: 0.5,
  trials: 3,
  approvedAt: "2026-01-31",
  ...changes,
});
const approved = (changes = {}) => ({
  name: "answers",
  model: "model-a",
  questions: Object.fromEntries(cases.map((question) => [question.id, result(question)])),
  ...changes,
});
const starts = (code) =>
  `import { runEvals } from "@mapringg/jigo/evals";\nimport { model, task, checks } from "./run.ts";\n\n${code}\n`;
const manifest = (scripts, extra = {}) => json({ dependencies: { hono: "5" }, scripts, ...extra });

const PLAIN = {
  "package.json": json({ scripts: { test: "pnpm -r test", evaluate: "node --eval 1" } }),
  [MANIFEST]: manifest({ test: "vitest run" }),
  "apps/api/src/app.ts": 'export const app = createApp().route("/api/orders", orders);\n',
  "apps/api/src/features/orders/routes.ts": 'export const orders = createApp().get("/", (c) => c.json([]));\n',
  "apps/api/src/features/orders/routes.test.ts":
    'import { expect, test } from "vitest";\n\ntest("lists", () => {\n  expect(1).toBe(1);\n});\n',
  "apps/api/src/lib/chat.ts": "export const ask = () => 1;\n",
  ".github/check.sh": 'eval "$affected"\nmongo --eval "1"\n',
};
const EVALS = {
  ...PLAIN,
  [MANIFEST]: manifest({ test: "vitest run", "evals:answers": COMMAND }),
  [START]: starts("await runEvals(import.meta.url, { model, task, checks });"),
  [`${FOLDER}/run.ts`]: "export const run = (task) => task();\n",
  [QUESTIONS]: json({ about: "Shared facts", cases }),
  [APPROVED]: json(approved()),
};

function problems(t, changes = {}, base = EVALS) {
  const root = tree(t, Object.fromEntries(Object.entries({ ...base, ...changes }).filter(([, text]) => text !== null)));
  initRepo(root);
  return appTestProblems(root);
}
const withScripts = (scripts) => ({ [MANIFEST]: manifest({ "evals:answers": COMMAND, ...scripts }) });

test("a repo without evals and a repo with evals in their place both pass", (t) => {
  deepEqual(problems(t, {}, PLAIN), []);
  deepEqual(problems(t), []);
});

test("an eval command runs its own file with node, after anything else it needs", (t) => {
  const missing = [`${MANIFEST}: Add an evals:answers script that runs "${COMMAND}".`];
  for (const command of [
    `node src/lib/evals/check.ts && ${COMMAND}`,
    "NODE_ENV=development node --env-file .env --no-warnings ./src/lib/evals/answers.evals.ts --all",
    `${COMMAND} --suite e2e`,
  ])
    deepEqual(problems(t, withScripts({ "evals:answers": command })), [], command);
  for (const command of [
    "tsx src/lib/evals/answers.evals.ts",
    "node src/lib/evals/other.evals.ts",
    "node src/lib/evals/answers.evals.ts.bak",
    "node setup.ts; tsx src/lib/evals/answers.evals.ts",
  ])
    deepEqual(problems(t, withScripts({ "evals:answers": command })), missing, command);
  deepEqual(problems(t, { [MANIFEST]: manifest({}) }), missing);
  for (const command of [
    `vitest run && ${COMMAND}`,
    `${COMMAND} && vitest run`,
    "node --test src/lib/evals/answers.evals.ts",
    "node --env-file=.env --test src/lib/evals/answers.evals.ts",
  ])
    deepEqual(
      problems(t, withScripts({ "evals:answers": command })),
      [`${MANIFEST}: Take the test runner out of the evals:answers script; an eval is a plain Node script.`],
      command,
    );
  deepEqual(problems(t, withScripts({ "evals:all": "node all.ts" })), [
    `${MANIFEST}: Remove or rename the evals:all script; an eval command is evals:<name> in its app, for apps/<app>/src/lib/evals/<name>.evals.ts.`,
  ]);
});

test("each eval starts with jigo's own runner, so a copy cannot drift from the standard", (t) => {
  const own = [
    `${START}: Start this eval with runEvals(import.meta.url, { ... }), imported here from @mapringg/jigo/evals; a copy or another runner drifts away from the standard.`,
  ];
  const call = "await runEvals(import.meta.url, { model, task, checks });\n";
  for (const code of [
    'import { runEvals as start } from "@mapringg/jigo/evals";\nconst all = await start(import.meta.url, { checks() {} });\n',
    starts("await runEvals(import.meta.url, { ...settings });"),
    starts("await runEvals(import.meta.url, settings);"),
  ])
    deepEqual(problems(t, { [START]: code }), [], code);
  for (const code of [
    "",
    `import { runEvals } from "./runner.ts";\n${call}`,
    `import type { runEvals } from "./runner.ts";\nconst { runEvals } = await import("@mapringg/jigo/evals");\n${call}`,
    `import type { runEvals } from "@mapringg/jigo/evals";\n${call}`,
    `import { type runEvals } from "@mapringg/jigo/evals";\n${call}`,
    `import type { EvalSuite } from "@mapringg/jigo/evals";\nconst runEvals = async () => {};\n${call}`,
    'import { runEvals } from "@mapringg/jigo/evals";\n',
    starts('await runEvals("file:///other.evals.ts", { model, task, checks });'),
  ])
    deepEqual(problems(t, { [START]: code }), own, code);
  deepEqual(problems(t, { [START]: starts("await runEvals(import.meta.url, { model, task, judge });") }), [
    `${START}: Add checks to runEvals: facts that code can check. Every eval needs them, also one with a judge.`,
  ]);
  match(problems(t, { [START]: "const = 1;\n" }).join("\n"), /answers\.evals\.ts: Fix the syntax error/);
});

test("evals never run as part of another script, CI or a Git hook", (t) => {
  for (const command of [
    "pnpm test:unit && pnpm evals:answers",
    COMMAND,
    'pnpm run "/^evals:.*/"',
    "run-s evals:*",
    "pnpm evals:$NAME",
  ])
    deepEqual(
      problems(t, withScripts({ test: command })),
      [`${MANIFEST}: Take the eval out of the test script; evals cost money and run only by their own command.`],
      command,
    );
  deepEqual(problems(t, { "package.json": json({ scripts: { ci: "pnpm --filter api evals:answers" } }) }), [
    "package.json: Take the eval out of the ci script; evals cost money and run only by their own command.",
  ]);
  for (const file of [".github/workflows/ci.yml", ".github/check.sh", ".githooks/pre-push", ".husky/pre-commit"])
    deepEqual(problems(t, { [file]: "run: pnpm --filter api evals:answers\n" }), [
      `${file}: Take the eval out of this file; evals cost money and never run in CI or a Git hook.`,
    ]);
  for (const command of [
    "pnpm --filter api evals:${{ matrix.name }}",
    "pnpm evals:$NAME",
    "pnpm evals:{answers,more}",
    "pnpm evals:'answers'",
    'for f in a.ts src/lib/evals/*.evals.ts; do node "$f"; done',
    "node src/lib/evals/${{ matrix.name }}.evals.ts",
    "node src/lib/evals/{answers,more}.evals.ts",
    'node src/lib/evals/"$NAME".evals.ts',
    "|\n  #\n  pnpm evals:answers",
  ])
    deepEqual(
      problems(t, { ".github/workflows/ci.yml": `run: ${command}\n` }),
      [".github/workflows/ci.yml: Take the eval out of this file; evals cost money and never run in CI or a Git hook."],
      command,
    );
  deepEqual(
    problems(t, {
      ".github/check.sh":
        "# never evals:answers\n#\n  # nor evals:more\nknip --exclude 'src/lib/evals/*.evals.ts' '.evals.ts'\n",
      ".github/pull_request_template.md": "Ran `pnpm evals:answers`?\n",
      "scripts/notes.md": "pnpm evals:answers\n",
    }),
    [],
  );
});

test("eval files use no test runner, whatever hides it", (t) => {
  const file = `${FOLDER}/run.ts`;
  for (const source of [
    "vitest",
    "vitest/node",
    "node:test",
    "jest",
    "e2e",
    "evalite",
    "vitest-evals",
    "../a.fixture.ts",
  ])
    deepEqual(
      problems(t, { [file]: `import { x } from "${source}";\nexport const run = () => x;\n` }),
      [`${file}:1: Remove the import of ${source}; ${NOT_A_TEST}`],
      source,
    );
  for (const name of ["run.ts", "run.fixture.ts"])
    deepEqual(
      problems(t, {
        [`${FOLDER}/${name}`]:
          'import { vi } from "vitest";\nimport { expect } from "e2e";\nexport const run = () => 1;\n',
      }),
      [
        `${FOLDER}/${name}:1: Remove the import of vitest; ${NOT_A_TEST}`,
        `${FOLDER}/${name}:2: Remove the import of e2e; ${NOT_A_TEST}`,
      ],
      name,
    );
  match(problems(t, { [file]: 'const { startVitest } = await import("vitest/node");\n' }).join("\n"), /vitest\/node/);
});

test("the test rule still refuses tests inside the evals folder", (t) => {
  deepEqual(problems(t, { [`${FOLDER}/run.test.ts`]: 'import { test } from "vitest";\ntest("a", () => run());\n' }), [
    `${FOLDER}/run.test.ts: Delete this test file; prove the behavior in apps/<app>/e2e/<flow>.test.ts or in an API area's routes.test.ts or tools.test.ts.`,
  ]);
  deepEqual(problems(t, { [`${FOLDER}/run.ts`]: 'import { test } from "vitest";\ntest("a", () => run());\n' }), [
    `${FOLDER}/run.ts:2: Move this test into an E2E, routes.test.ts or tools.test.ts file; no other file holds tests.`,
  ]);
});

test("nothing outside the folder uses eval code", (t) => {
  const advice = (source) =>
    `Remove the import of ${source}; only evals use eval code. Move what the app or its tests need out of src/lib/evals/.`;
  for (const [file, code, source] of [
    ["apps/api/src/lib/a.ts", 'import { run } from "#/lib/evals/run.ts";', "#/lib/evals/run.ts"],
    ["apps/api/src/lib/a.ts", 'export * from "./evals/run.ts";', "./evals/run.ts"],
    ["apps/api/src/lib/a.ts", 'const run = await import("./evals/run.ts");', "./evals/run.ts"],
    ["apps/api/src/lib/a.ts", 'const run = require("./evals/run.ts");', "./evals/run.ts"],
    [
      "packages/shared/src/a.ts",
      'import "../../../apps/api/src/lib/evals/run.ts";',
      "../../../apps/api/src/lib/evals/run.ts",
    ],
  ])
    deepEqual(problems(t, { [file]: `${code}\n` }), [`${file}:1: ${advice(source)}`], code);
  const area = "apps/api/src/features/orders/routes.test.ts";
  deepEqual(problems(t, { [area]: `import { run } from "#/lib/evals/run.ts";\n${EVALS[area]}` }), [
    `${area}:1: ${advice("#/lib/evals/run.ts")}`,
  ]);
  deepEqual(problems(t, { "apps/api/src/lib/a.ts": 'import { x } from "./evals-list.ts";\n' }), []);
});

test("each eval has questions with their own ids", (t) => {
  const found = (text) => problems(t, { [QUESTIONS]: text });
  deepEqual(found(null), [`${QUESTIONS}: Add the questions of answers.evals.ts: { "cases": [{ "id": "...", ... }] }.`]);
  match(found("{")[0], /questions\/answers\.json: Fix the JSON; jigo cannot read this file/);
  for (const data of [[], {}, null, { cases: [] }, { cases: {} }])
    deepEqual(
      found(json(data)),
      [`${QUESTIONS}: Write an object whose "cases" is a list with at least one question.`],
      json(data),
    );
  for (const id of [undefined, "", 7])
    deepEqual(found(json({ cases: [cases[0], { id }] })), [
      `${QUESTIONS}: Give question 2 in "cases" an "id", as text that is not empty.`,
    ]);
  deepEqual(found(json({ cases: [cases[0], cases[0]] })), [
    `${QUESTIONS}: Give each question its own "id"; used more than once: c01.`,
  ]);
});

test("each eval has approved results in one shape", (t) => {
  const found = (text) => problems(t, { [APPROVED]: text });
  match(found(null)[0], /approved\/answers\.json: Add the last approved results: run evals:answers/);
  match(found("{")[0], /Fix the JSON/);
  deepEqual(found("[]"), [`${APPROVED}: Write the approved results as one JSON object.`]);
  deepEqual(found(json(approved({ name: "other", model: " ", questions: [] }))), [
    `${APPROVED}: Set "name" to "answers", the name of the eval.`,
    `${APPROVED}: Set "model" to the model that answered.`,
    `${APPROVED}: Set "questions" to an object with the results of each question id.`,
  ]);
  const one = (changes) =>
    found(json(approved({ questions: { c01: result(cases[0], changes), c02: result(cases[1]) } })));
  deepEqual(one({ passRate: 1, trials: 9, approvedAt: "2026-01-31T10:00:00.000Z", preferred: "extra" }), []);
  for (const [key, values, wanted] of [
    ["passRate", [undefined, "1", -0.1, 1.1, null], 'a "passRate" from 0 to 1'],
    [
      "trials",
      [undefined, 2, 3.5, "3"],
      'at least 3 "trials", because fewer cannot tell a real loss from luck: run it again, then approve the new results',
    ],
    ["approvedAt", [undefined, "2026-02-31", "31/01/2026", 5], 'an "approvedAt" date, such as "2026-01-31"'],
    ["hash", [undefined, ""], 'its "hash", the SHA-256 of its JSON'],
  ])
    for (const value of values)
      deepEqual(
        one({ [key]: value }),
        [`${APPROVED}: Give each question ${wanted}; wrong or missing for c01.`],
        `${key} ${value}`,
      );
  match(found(json(approved({ questions: { c01: null, c02: result(cases[1]) } })))[0], /wrong or missing for c01/);
});

test("approved results belong to the current questions, one question at a time", (t) => {
  const asks = (list) => problems(t, { [QUESTIONS]: `${JSON.stringify({ cases: list }, null, 4)}\n` });
  const again = (ids) =>
    `${APPROVED}: These questions are new or changed since the approval: ${ids}; run evals:answers on them, then approve the new results.`;
  deepEqual(asks(cases), []);
  deepEqual(asks(cases.toReversed()), []);
  deepEqual(asks([cases[0], { ...cases[1], question: "Why now?" }]), [again("c02")]);
  deepEqual(asks([...cases, { id: "toString" }]), [again("toString")]);
  deepEqual(asks([cases[0]]), [`${APPROVED}: Delete the results of questions that no longer exist: c02.`]);
});

const labels = (count = 20, failures = 10) => ({
  cases: Array.from({ length: count }, (_, index) => ({
    id: `l${index}`,
    question: "c01",
    answer: `answer ${index}`,
    pass: index >= failures,
  })),
});
const calibrated = (people, agreed, items = [cases[0]]) => ({
  setup: "a hash",
  labels: hash([people.cases.toSorted((a, b) => (a.id < b.id ? -1 : 1)), items]),
  agreed,
});
const LABELS = `${FOLDER}/judge/answers.labels.json`;
const CALIBRATED = `${FOLDER}/judge/answers.calibrated.json`;
const RUN = "run evals:answers --calibrate-judge";

test("labels from people are optional, but need a judge that agrees with them once they exist", (t) => {
  const people = labels();
  const found = (record, changes = {}) =>
    problems(t, { [LABELS]: json(people), [CALIBRATED]: record && json(record), ...changes });
  deepEqual(found(calibrated(people, { failures: 8, passes: 8 })), []);
  deepEqual(found(null), [`${CALIBRATED}: Compare the judge with the labels: ${RUN}, then commit this file.`]);
  for (const agreed of [
    { failures: 7, passes: 10 },
    { failures: 10, passes: 7 },
  ])
    deepEqual(found(calibrated(people, agreed)), [
      `${CALIBRATED}: Improve the judge, then ${RUN}. It agreed with people on ${agreed.failures} of 10 failures and ${agreed.passes} of 10 passes; it needs 80% of each.`,
    ]);
  const mixed = { cases: people.cases.map((label, index) => ({ ...label, question: cases[index % 2].id })) };
  const reversed = {
    [LABELS]: json({ cases: mixed.cases.toReversed() }),
    [QUESTIONS]: json({ cases: cases.toReversed() }),
  };
  deepEqual(found(calibrated(mixed, { failures: 10, passes: 10 }, cases), reversed), []);
  const noted = { cases: people.cases.map((label) => ({ ...label, note: "a typo, fixed" })) };
  deepEqual(found(calibrated(people, { failures: 10, passes: 10 }), { [LABELS]: json(noted) }), []);
  const changed = `${CALIBRATED}: The labels or their questions changed since the judge was calibrated; ${RUN}.`;
  for (const record of [
    null,
    [],
    { ...calibrated(people, {}), setup: "" },
    calibrated(labels(21), { failures: 10, passes: 10 }),
    calibrated(people, { failures: 10, passes: 10 }, [{ ...cases[0], question: "Old?" }]),
  ])
    deepEqual(problems(t, { [LABELS]: json(people), [CALIBRATED]: json(record) }), [changed], json(record));
  for (const agreed of [undefined, { failures: 11, passes: 10 }, { failures: "10", passes: 10 }])
    deepEqual(found(calibrated(people, agreed)), [
      `${CALIBRATED}: The number of labels the judge agreed with is wrong; ${RUN}.`,
    ]);
  deepEqual(problems(t, { [CALIBRATED]: "{}" }), [
    `${CALIBRATED}: Put back judge/answers.labels.json, or delete this file too.`,
  ]);
  for (const kind of ["labels", "calibrated"])
    deepEqual(problems(t, { [`${FOLDER}/judge/answer.${kind}.json`]: "{}" }), [
      `${FOLDER}/judge/answer.${kind}.json: Delete or rename it; call it <name>.${kind}.json, for one <name>.evals.ts.`,
    ]);
});

test("each label says what a person thought of one answer", (t) => {
  const found = (data) => problems(t, { [LABELS]: json(data) });
  const one = (changes) => ({
    cases: labels().cases.map((label, index) => ({ ...label, ...(index === 3 && changes) })),
  });
  const size = (passes, failures) => [
    `${LABELS}: Label at least 20 answers, with at least 5 that pass and 5 that fail; this file has ${passes} that pass and ${failures} that fail.`,
  ];
  deepEqual(found(labels(19, 9)), size(10, 9));
  deepEqual(found(labels(30, 4)), size(26, 4));
  deepEqual(found(labels(30, 26)), size(4, 26));
  for (const [changes, message] of [
    [{ question: "c09" }, 'Set "question" to the id of a question of this eval; wrong for l3.'],
    [{ answer: null }, 'Give each label the "answer" a person judged; wrong for l3.'],
    [{ pass: "yes" }, 'Set "pass" to true or false, as a person judged it; wrong for l3.'],
    [{ answer: "answer 2" }, "Label each answer once; repeated in l3."],
  ])
    deepEqual(found(one(changes)), [`${LABELS}: ${message}`]);
  const twice = labels();
  twice.cases[0].answer = { total: 1, unit: "THB" };
  twice.cases[1].answer = { unit: "THB", total: 1 };
  deepEqual(found(twice), [`${LABELS}: Label each answer once; repeated in l1.`]);
});

test("a held-out set stands beside its eval and shares no question with it", (t) => {
  const name = "answers-held-out";
  const held = (items, base = {}) => ({
    [MANIFEST]: manifest({
      "evals:answers": COMMAND,
      [`evals:${name}`]: `node src/lib/evals/${name}.evals.ts`,
    }),
    [`${FOLDER}/${name}.evals.ts`]: EVALS[START],
    [`${FOLDER}/questions/${name}.json`]: json({ cases: items }),
    [`${FOLDER}/approved/${name}.json`]: json({
      name,
      model: "model-a",
      questions: Object.fromEntries(items.map((item) => [item.id, result(item)])),
    }),
    ...base,
  });
  const fresh = [{ id: "h01", question: "Who?" }];
  deepEqual(problems(t, held(fresh)), []);
  const shared = (ids) => [
    `${FOLDER}/questions/${name}.json: Take out the questions that answers has too, or give a different question its own id: ${ids}; a held-out question must be new to the prompt.`,
  ];
  deepEqual(problems(t, held([...fresh, { id: "h02", question: "Why?" }])), shared("h02"));
  deepEqual(problems(t, held([{ id: "c01", question: "Who?" }])), shared("c01"));
  const asks = (...items) => ({
    [QUESTIONS]: json({ cases: items }),
    [APPROVED]: json(approved({ questions: Object.fromEntries(items.map((item) => [item.id, result(item)])) })),
  });
  const deep = { id: "c01", question: "Who?", from: { page: 1, site: "a" } };
  deepEqual(
    problems(t, held([{ from: { site: "a", page: 1 }, question: "Who?", id: "h01" }], asks(deep))),
    shared("h01"),
  );
  deepEqual(problems(t, held([{ id: "h01" }], asks({ id: "c01" }))), []);
  deepEqual(
    problems(t, {
      ...held(fresh),
      [MANIFEST]: manifest({ [`evals:${name}`]: `node src/lib/evals/${name}.evals.ts` }),
      [START]: null,
      [QUESTIONS]: null,
      [APPROVED]: null,
    }),
    [`${FOLDER}/${name}.evals.ts: Add answers.evals.ts, the eval you tune with, or take -held-out out of this name.`],
  );
  const inWeb = Object.fromEntries(
    Object.entries(held(fresh)).map(([file, content]) => [file.replace("apps/api", "apps/web"), content]),
  );
  inWeb["apps/web/package.json"] = manifest({ [`evals:${name}`]: `node src/lib/evals/${name}.evals.ts` });
  match(problems(t, inWeb).join(), /apps\/web\/\S+-held-out\.evals\.ts: Add answers\.evals\.ts/);
});

test("files that belong to no eval are refused", (t) => {
  for (const kind of ["questions", "approved"])
    for (const name of ["old.json", "deep/answers.json", "answers.ts"])
      deepEqual(problems(t, { [`${FOLDER}/${kind}/${name}`]: "" }), [
        `${FOLDER}/${kind}/${name}: Delete or rename it; ${kind}/ holds only <name>.json, one for each <name>.evals.ts.`,
      ]);
  deepEqual(problems(t, { "apps/api/src/lib/more.evals.ts": "" }), [
    "apps/api/src/lib/more.evals.ts: Move this eval to apps/<app>/src/lib/evals/<name>.evals.ts, with a kebab-case name.",
  ]);
});

test("a repo with one old eval package hears what to use instead", (t) => {
  for (const [name, why] of [
    ["evalite", "which is no longer maintained"],
    ["vitest-evals", "which runs evals as tests"],
  ])
    deepEqual(problems(t, { "package.json": json({ devDependencies: { [name]: "1" } }) }, PLAIN), [
      `package.json: Remove ${name}, ${why}; write each eval as a plain Node script, apps/<app>/src/lib/evals/<name>.evals.ts.`,
    ]);
});

test("a repo with the old layout gets one message that lists every change", (t) => {
  const found = problems(
    t,
    {
      [MANIFEST]: manifest(
        { evals: "evalite run src/lib/evals", "eval:models": "tsx src/lib/evals/models.ts" },
        { devDependencies: { evalite: "1" } },
      ),
      [`${FOLDER}/quality.eval.ts`]: 'import { evalite } from "evalite";\n\nevalite("quality", {});\n',
      [`${FOLDER}/models.ts`]: "run();\n",
    },
    PLAIN,
  );
  equal(found.length, 1, found.join("\n"));
  const [title, ...changes] = found[0].split("\n");
  match(title, /^AI evals: Move them to the standard layout; \S+references\/evals\.md says how\./);
  deepEqual(
    changes.map((line) => line.slice(0, 52)),
    [
      `  - ${MANIFEST}: Remove evalite, which is no longer maintained`,
      `  - ${FOLDER}/quality.eval.ts: Move this eval`,
      `  - ${FOLDER}: Name the file that starts`,
      `  - ${FOLDER}/quality.eval.ts:1: Remove the import`,
      `  - ${MANIFEST}: Remove or rename the evals script`,
      `  - ${MANIFEST}: Remove or rename the eval:models script`,
    ].map((line) => line.slice(0, 52)),
  );
});
