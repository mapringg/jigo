import { deepEqual, equal, match, throws } from "node:assert/strict";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { applyText, listProblems } from "../core/parity-list.mjs";
import { parityEndProblems, parityProblems } from "../core/parity.mjs";
import { comparePart } from "../testing/parity.mjs";
import { initRepo } from "./git.mjs";
import { tree } from "./tree.mjs";

const JIGO = join(import.meta.dirname, "..");
const DIR = ".claude/skills/parity-shop";
const SKILL = `---
name: parity-shop
description: "Compare the shop with the old one."
---

# Parity of the shop

Follow the shared [parity](../../../node_modules/@mapringg/jigo/.claude/skills/parity/SKILL.md) skill.

## Run

Run \`node ${DIR}/scripts/parity.mjs\`.

## Safety

Nothing leaves this machine.

## Records

See the [list](parity.json).
`;
const TODAY = "2026-02-01";
const decided = "2026-01-31";
const dash = {
  kind: "old-bug",
  reason: "The old app shows 0 for a missing total.",
  decided,
  source: "old-shop:src/orders.tsx:40-44",
  text: { side: "old", find: "Total 0", replace: "Total -" },
};
const list = (changes = {}) => ({
  stage: "porting",
  old: { "old-shop": "a".repeat(40) },
  apps: ["web"],
  outside: {},
  items: [
    {
      id: "orders",
      status: "ported",
      app: "web",
      old: "/order-list",
      new: "/orders",
      parts: { table: ["dash"] },
      controls: { Export: "ported" },
    },
    { id: "refunds", status: "pending", app: "web", old: "/refunds" },
  ],
  decisions: { dash },
  keep: { "Order totals include refunds": null },
  ...changes,
});
const SCRIPT = `#!/usr/bin/env node
import { runParity } from "@mapringg/jigo/parity";

await runParity(import.meta.dirname, { start, read });
`;

function shop(t, { parity = list(), files = {}, setting = true } = {}) {
  const root = tree(t, {
    "package.json": JSON.stringify({ jigo: { parity: setting } }),
    "apps/web/package.json": JSON.stringify({ dependencies: { next: "1" } }),
    "apps/web/src/app/orders/page.tsx": "",
    [`${DIR}/SKILL.md`]: SKILL,
    [`${DIR}/parity.json`]: JSON.stringify(parity),
    [`${DIR}/scripts/parity.mjs`]: SCRIPT,
    ...files,
  });
  chmodSync(join(root, DIR, "scripts/parity.mjs"), 0o755);
  for (const host of [".codex", ".gemini"]) {
    mkdirSync(join(root, host, "skills"), { recursive: true });
    symlinkSync(`../../${DIR}`, join(root, host, "skills", "parity-shop"));
  }
  return root;
}

test("a parity skill in the shared shape passes", (t) => {
  deepEqual(parityProblems(shop(t)), []);
  deepEqual(parityProblems(tree(t, { "README.md": "x" })), []);
});

test("the setting and the skill must agree", (t) => {
  match(
    parityProblems(shop(t, { setting: false })).join(),
    /Set "jigo": \{ "parity": true \} in package\.json, or delete/,
  );
  match(parityProblems(shop(t, { setting: "yes" })).join(), /to true or false/);
  match(parityProblems(tree(t, { "package.json": '{"jigo":{"parity":true}}' })).join(), /this repo has 0/);
  match(parityProblems(shop(t, { files: { ".claude/skills/parity-two/SKILL.md": "" } })).join(), /this repo has 2/);
});

test("a parity skill that drifts from the shape is reported", (t) => {
  const root = shop(t, {
    files: {
      [`${DIR}/SKILL.md`]: SKILL.replace("## Safety", "## Notes")
        .replace("(parity.json)", "(list.json)")
        .replace("scripts/parity.mjs", "scripts/compare.mjs")
        .replace("node_modules/@mapringg/jigo/", ""),
      [`${DIR}/scripts/parity.mjs`]: "console.log('1 same');\n",
      [`${DIR}/notes.md`]: "",
      "apps/web/src/app/new-page/page.tsx": "",
    },
  });
  rmSync(join(root, ".gemini"), { recursive: true });
  chmodSync(join(root, DIR, "scripts/parity.mjs"), 0o644);
  deepEqual(parityProblems(root), [
    `${DIR}/SKILL.md: Use exactly ## Run, ## Safety, ## Records, in that order.`,
    `${DIR}/SKILL.md: Link the shared [parity](../../../node_modules/@mapringg/jigo/.claude/skills/parity/SKILL.md) skill.`,
    `${DIR}/SKILL.md: Link parity.json.`,
    `${DIR}/SKILL.md: Show how to run \`node ${DIR}/scripts/parity.mjs\`.`,
    `${DIR}/scripts/parity.mjs: Make it executable.`,
    `${DIR}/scripts/parity.mjs: Import { runParity } from "@mapringg/jigo/parity" and call it once, so jigo reads both apps, compares them and gives the result.`,
    `${DIR}/notes.md: Move this into references/ or scripts/.`,
    `${DIR}/parity.json: Add the web page /new-page to items.`,
    ".gemini/skills/parity-shop: Link it to ../../.claude/skills/parity-shop.",
  ]);
});

test("the list names real apps, pages and tests", (t) => {
  const items = [{ ...list().items[0], new: "/order" }];
  const problems = parityProblems(
    shop(t, { parity: list({ apps: ["web", "admin"], items, keep: { Totals: "apps/web/src/total.test.ts" } }) }),
  ).join("\n");
  match(problems, /Remove "admin" from apps/);
  match(problems, /Add the web page \/orders to items/);
  match(problems, /Fix the item for \/order; apps\/web has no such page/);
  match(problems, /keep "Totals": Name an existing end-to-end test/);
});

test("every item and decision must be complete", () => {
  const problems = (changes) => listProblems(list(changes), { today: TODAY });
  const [orders, refunds] = list().items;
  const one = (item) => problems({ items: [item, refunds] }).join("\n");
  const decision = (changes) => problems({ decisions: { dash: { ...dash, ...changes } } }).join("\n");
  deepEqual(problems(), []);
  for (const [found, message] of [
    [problems({ extra: 1 }).join(), /Remove "extra"/],
    [problems({ old: { "old-shop": "main" } }).join(), /full commit/],
    [problems({ outside: { "*.example.com": "x" } }).join(), /full host names/],
    [one({ ...orders, status: "skipped" }), /Set status to one of/],
    [one({ ...orders, note: "x" }), /Remove "note"/],
    [one({ ...orders, parts: {} }), /every part to compare/],
    [one({ ...orders, parts: { table: ["gone"] } }), /names the decision "gone"/],
    [one({ ...orders, controls: undefined }), /every button, menu, link and pop-up/],
    [one({ ...orders, controls: { Export: "skipped" } }), /Set the control "Export"/],
    [one({ ...refunds, id: "orders" }), /Remove it; no item uses it/],
    [problems({ items: [orders, { ...refunds, id: "orders" }] }).join(), /the same id/],
    [problems({ items: [orders, { ...orders, id: "two" }] }).join(), /the same new page or route/],
    [one({ id: "print", status: "cut", app: "web", old: "/print", decision: "gone" }), /the decision that explains it/],
    [decision({ kind: "harmless" }), /Set kind to one of/],
    [decision({ reason: " " }), /Say why/],
    [decision({ decided: "2026-02-30" }), /the day it was decided/],
    [decision({ decided: "2026-02-02" }), /the day it was decided/],
    [decision({ source: "src/orders.tsx:40" }), /old code as/],
    [decision({ kind: "design", source: "https://www.figma.com/design/x" }), /node-id/],
    [decision({ text: undefined }), /Give the decision "dash" a text/],
    [decision({ text: { ...dash.text, find: "{word}" } }), /Include exact text/],
  ])
    match(found, message);
});

test("a migration ends only when nothing is open and every kept result has a test", () => {
  const problems = listProblems(list({ stage: "done" }), { today: TODAY }).join("\n");
  match(problems, /refunds: Port or cut it before stage is done/);
  match(problems, /Move it into a test before stage is done/);
  match(listProblems(list({ stage: "done", keep: {} }), { today: TODAY }).join(), /List in keep the results/);
});

test("an accepted text is exact, apart from one number or word", () => {
  const apply = (text, find, replace) => applyText(text, { find, replace });
  equal(apply("Total 0 baht", "Total 0", "Total -"), "Total - baht");
  for (const text of ["Total 05", "Total 0.5", "SubTotal 0", "Total 0k"])
    equal(apply(text, "Total 0", "Total -"), text);
  equal(apply("3 influencers found", "{number} influencers", "{number} people"), "3 people found");
  equal(apply("1,204.5 of 7", "{number} of {number}", "{number}/{number}"), "1,204.5/7");
  equal(apply("Posted 12 Jan 2026 x", "Posted {number} {word} {number}", ""), "x");
  for (const text of ["1 000 baht", "Total 1 000"])
    equal(apply(apply(text, "{number} baht", "THB {number}"), "Total {number}", "{number}"), text);
  equal(apply("Pen 3 0 baht", "0 baht", "- baht"), "Pen 3 - baht");
  equal(apply("Page 1 20 results", "{number} results", "{number} rows"), "Page 1 20 rows");
  equal(apply("a+b (c)", "a+b (c)", "$& $'"), "$& $'");
  const problems = (find, replace) =>
    listProblems(list({ decisions: { dash: { ...dash, text: { side: "old", find, replace } } } }), { today: TODAY });
  deepEqual(problems("Total 0", ""), []);
  deepEqual(problems("Total {number}", "{number}"), []);
  const both = (replace) => ({ dash: { ...dash, text: { side: "both", find: "Total {number}", replace } } });
  equal(listProblems(list({ decisions: both("Total") }), { today: TODAY }).length, 1);
  equal(listProblems(list({ decisions: both("{number}") }), { today: TODAY }).length, 0);
  for (const [find, replace] of [
    ["", "x"],
    ["{word} {number}", "x"],
    ["Total {any}", "x"],
    ["Total {number", "x"],
    ["Total 0", "{number}"],
    ["Total {number}", "{number} {number}"],
    ["Total 0", " Total  0"],
    [1, "x"],
  ])
    equal(problems(find, replace).length > 0, true, `${find} -> ${replace}`);
});

test("malformed values are reported, never skipped or thrown", () => {
  const [orders, refunds] = list().items;
  const count = (changes) => listProblems(list(changes), { today: TODAY }).length;
  for (const value of [{ toString: 1, valueOf: 1 }, [["ported"]], ["pending"], null, 1]) {
    const shown = JSON.stringify(value);
    for (const key of ["id", "status", "app", "old", "new", "parts", "controls"])
      equal(count({ items: [{ ...orders, [key]: value }, refunds] }) > 0, true, `${key}: ${shown}`);
    equal(count({ items: [value, orders] }) > 0, true, shown);
    for (const key of ["kind", "reason", "decided", "source", "text"])
      equal(count({ decisions: { dash: { ...dash, [key]: value } } }) > 0, true, `${key}: ${shown}`);
    for (const key of ["stage", "old", "apps", "outside", "items", "decisions"])
      equal(count({ [key]: value }) > 0, true, `${key}: ${shown}`);
  }
  equal(count({ old: { "old-shop": ["a".repeat(40)] } }) > 0, true);
  equal(count({ decisions: { dash: { ...dash, source: "constructor:x.ts:1" } } }) > 0, true);
  equal(count({ items: [{ ...orders, status: "constructor" }, refunds] }) > 0, true);
});

test("a part is the same, accepted, empty or a failure, and nothing in between", () => {
  const rule = { id: "dash", ...dash };
  const none = { id: "none", kind: "no-data", reason: "No refunds exist." };
  const verdict = (...args) => comparePart(...args).verdict;
  equal(verdict("Total  5\n", "Total 5"), "same");
  equal(verdict("Total 0", "Total -", [rule]), "accepted");
  equal(verdict("Total 0", "Total -"), "different");
  equal(verdict("Total 0", "Total 7", [rule]), "different");
  equal(verdict("Total 5", "Total 5", [rule]), "different");
  equal(verdict("", ""), "different");
  equal(verdict("", "", [none]), "empty");
  equal(verdict("Total 5", "Total 5", [none]), "different");
  equal(verdict("", "Total 5"), "different");
});

test("the comparison cannot be deleted before its stage is done", (t) => {
  const root = shop(t);
  initRepo(root);
  const git = (...args) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: root, encoding: "utf8" }).trim();
  const commit = () => {
    git("add", "-A");
    git("commit", "-qm", "x");
    return git("rev-parse", "HEAD");
  };
  const porting = commit();
  writeFileSync(join(root, DIR, "parity.json"), JSON.stringify(list({ stage: "done" })));
  const done = commit();
  deepEqual(parityEndProblems(root, porting), []);
  rmSync(join(root, DIR), { recursive: true });
  match(parityEndProblems(root, porting).join(), /Merge it with "stage": "done" first/);
  deepEqual(parityEndProblems(root, done), []);
});

const SERVER = `import { createServer } from "node:http";
import { connect } from "node:net";
import { writeFileSync } from "node:fs";
const [name, file] = process.argv.slice(2);
let reads = 0;
const outside = await fetch("https://api.example.com/pay").then(() => "sent", (error) => error.cause.code);
const raw = await new Promise((resolve) => connect(443, "203.0.113.7").once("error", (error) => resolve(error.code)));
const server = createServer((request, response) => {
  reads += 1;
  const total = name === "old" ? "Total 0" : "Total -";
  const path = request.url.slice(1);
  response.end({ orders: total, drift: name + (name === "old" ? reads : ""), wrong: name, guard: outside + " " + raw + " " + server.address().address }[path] ?? "");
});
server.listen(0, "0.0.0.0", () => writeFileSync(file, String(server.address().port)));
`;
const RUN = `import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { runParity } from "@mapringg/jigo/parity";
const here = import.meta.dirname;
const origins = {};
async function start({ launch }) {
  for (const side of ["old", "new"]) {
    const file = join(here, side + ".port");
    rmSync(file, { force: true });
    if (process.env.UNGUARDED !== side) launch(side, process.execPath, [join(here, "server.mjs"), side, file]);
    while (process.env.UNGUARDED !== side && !(existsSync(file) && readFileSync(file, "utf8"))) await sleep(20);
    origins[side] = process.env.UNGUARDED === side ? "http://localhost:1" : "http://127.0.0.1:" + readFileSync(file, "utf8");
  }
  return origins;
}
async function read({ origin, path }) {
  return { table: await (await fetch(origin + path)).text() };
}
await runParity(here, { start, read });
`;

function running(t, items, extra = {}) {
  const parity = list({
    items: items.map(([id, ids]) => ({
      id,
      status: "ported",
      app: "web",
      old: `/${id}`,
      new: `/${id}`,
      parts: { table: ids },
      controls: { none: "ported" },
    })),
  });
  if (!items.some(([, ids]) => ids.includes("dash"))) parity.decisions = {};
  const root = shop(t, {
    parity,
    files: { [`${DIR}/scripts/server.mjs`]: SERVER, [`${DIR}/scripts/parity.mjs`]: RUN, ...extra },
  });
  mkdirSync(join(root, "node_modules/@mapringg"), { recursive: true });
  symlinkSync(JIGO, join(root, "node_modules/@mapringg/jigo"));
  const run = (args = [], env = {}) =>
    spawnSync(process.execPath, [join(root, DIR, "scripts/parity.mjs"), ...args], {
      encoding: "utf8",
      env: { ...process.env, ...env },
      timeout: 30_000,
    });
  run.later = () =>
    new Promise((resolve) => {
      execFile(
        process.execPath,
        [join(root, DIR, "scripts/parity.mjs")],
        { timeout: 30_000 },
        (error, stdout, stderr) => resolve({ status: error?.code ?? 0, stdout, stderr }),
      );
    });
  return run;
}

test("a run reads both apps, keeps them on this machine and accepts only recorded differences", (t) => {
  const result = running(t, [
    ["orders", ["dash"]],
    ["guard", []],
  ])();
  equal(result.stderr, "");
  equal(result.status, 0, result.stdout);
  match(result.stdout, /orders:\n {2}table: accepted, dash: The old app shows 0 for a missing total\. \(2026-01-31\)/);
  match(result.stdout, /guard: same/);
  match(result.stdout, /Refused outside addresses: 203\.0\.113\.7, api\.example\.com/);
  match(result.stdout, /1 same, 1 accepted, 0 empty, 0 different, 0 unreliable, 0 failed/);
});

test("a run fails on a difference, an unsteady old app and an unguarded app", (t) => {
  const run = running(t, [
    ["wrong", []],
    ["drift", []],
    ["guard", []],
  ]);
  const result = run();
  equal(result.status, 1);
  match(result.stdout, /wrong:\n {2}table: different, the texts differ\n {4}old: "old"\n {4}new: "new"/);
  match(result.stdout, /drift:\n {2}table: unreliable/);
  match(result.stdout, /1 same, 0 accepted, 0 empty, 1 different, 1 unreliable, 0 failed/);
  equal(run(["guard"]).status, 0);
  const unknown = run(["gone"]);
  equal(unknown.status, 1);
  match(unknown.stderr, /pass one ported item, or nothing for all: wrong, drift, guard/);
  const unguarded = run([], { UNGUARDED: "new" });
  equal(unguarded.status, 1);
  match(unguarded.stderr, /nothing answers at http:\/\/localhost:1, the new app's origin/);
});

test("a run that crashes or loses its terminal leaves nothing running", async (t) => {
  for (const crash of ['setTimeout(() => { throw new Error("boom"); });', 'process.kill(process.pid, "SIGHUP");']) {
    const pids = join(tree(t, { x: "" }), "pids");
    const record = `import { appendFileSync } from "node:fs";\nappendFileSync(${JSON.stringify(pids)}, process.pid + "\\n");\n`;
    const head = "async function read({ origin, path }) {";
    const run = running(t, [["guard", []]], {
      [`${DIR}/scripts/server.mjs`]: record + SERVER,
      [`${DIR}/scripts/parity.mjs`]: RUN.replace(head, () => `${head}\n  ${crash}\n  await sleep(10_000);`),
    });
    equal(run().status === 0, false);
    await sleep(200);
    const started = readFileSync(pids, "utf8").trim().split("\n").map(Number);
    equal(started.length, 2);
    for (const pid of started) throws(() => process.kill(pid, 0), { code: "ESRCH" });
  }
});

test("a port a guarded process only tried is no proof for the server that takes it next", (t) => {
  const probe = `import { createServer } from "node:net";
import { writeFileSync } from "node:fs";
const server = createServer();
server.listen(0, () => {
  const { port } = server.address();
  server.close(() => setTimeout(() => writeFileSync(process.argv[3], String(port)), 100));
});
setTimeout(() => {}, 20_000);
`;
  const run = running(t, [["guard", []]], { [`${DIR}/scripts/server.mjs`]: probe });
  const result = run();
  equal(result.status, 1);
  match(result.stderr, /nothing answers at http:\/\/127\.0\.0\.1:\d+, the old app's origin/);
});

test("a server jigo did not start is never read, even on the other loopback address", async (t) => {
  const plain = createServer((socket) => socket.destroy());
  const listening = (port, host) => new Promise((resolve) => plain.listen(port, host, resolve));
  t.after(() => plain.close());
  await listening(0, "::1");
  const { port } = plain.address();
  const start = `const own = { old: ${port}, new: 0 }[process.argv[2]];\n`;
  const files = {
    [`${DIR}/scripts/server.mjs`]: start + SERVER.replace('server.listen(0, "0.0.0.0"', "server.listen(own"),
    [`${DIR}/scripts/parity.mjs`]: RUN.replace('"http://127.0.0.1:"', '"http://localhost:"'),
  };
  const taken = await running(t, [["guard", []]], files).later();
  equal(taken.status, 1);
  match(taken.stderr, /the server at ::1 port \d+ did not prove that it refuses outside addresses; start the old app/);
  await new Promise((resolve) => plain.close(resolve));
  const free = await running(t, [["guard", []]], files).later();
  equal(free.status, 0, free.stderr + free.stdout);
});
