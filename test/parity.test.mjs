import { deepEqual, equal, match, throws } from "node:assert/strict";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { applyText, listProblems } from "../core/parity-list.mjs";
import { proofHash } from "../core/parity-proof.mjs";
import { parityEndProblems, parityProblems } from "../core/parity.mjs";
import { changes, compareControls, comparePart, partText } from "../testing/parity-compare.mjs";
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
  refused: {},
  failing: {},
  errors: ["Could not load", "leaked"],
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
    "AGENTS.md": `Use [parity-shop](${DIR}/SKILL.md) when porting.\n`,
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
  match(parityProblems(shop(t, { parity: list({ apps: [{ toString: 1 }] }) })).join(), /List in apps the folders/);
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
    [problems({ refused: { "a.example.com": "" } }).join(), /List in refused only full host names/],
    [problems({ outside: { "a.co": "x" }, refused: { "a.co": "x" } }).join(), /not in both/],
    [problems({ failing: { "/api/session": "x" } }).join(), /List in failing only requests/],
    [problems({ errors: [] }).join(), /every text the apps show when something fails/],
    [one({ ...orders, new: "/orders/[id]" }), /Add inputs, with real addresses/],
    [one({ ...orders, old: "/order-list/:id" }), /Add inputs, with real addresses/],
    [one({ ...orders, inputs: {} }), /at least one input/],
    [
      one({ ...orders, old: "/orders/:id{[}", inputs: { a: { old: "/orders/1", new: "/orders" } } }),
      /Set old to a real address of \/orders\/:id\{\[\}/,
    ],
    [one({ ...orders, parts: { " ": [] } }), /Give every part a name/],
    [one({ ...orders, controls: { " ": "ported" } }), /Give every control a name/],
    [problems({ old: { "": "a".repeat(40) } }).join(), /full commit/],
    [problems({ keep: { "": null } }).join(), /Give every result in keep a name/],
    [one({ ...orders, new: "ALL /orders" }), /Add inputs with the method to read/],
    [
      one({ ...orders, inputs: { a: { old: "/order-list", new: "/refunds" } } }),
      /Set new to a real address of \/orders/,
    ],
    [
      one({ ...orders, new: "/orders/[id]", inputs: { a: { old: "/order-list", new: "/orders/[id]" } } }),
      /Input "a": Set new to a real address/,
    ],
    [
      one({ ...orders, new: "/orders/[id]/rows", inputs: { a: { old: "/order-list", new: "/orders/7/log" } } }),
      /real address of \/orders\/\[id\]\/rows/,
    ],
    [one({ ...orders, inputs: { a: { old: "/order-lists", new: "/orders" } } }), /Set old to a real address/],
    [one({ ...orders, parts: { controls: [] } }), /Rename the part "controls"/],
    [one({ ...orders, controls: { none: "ported", Export: "ported" } }), /Use only "none"/],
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

test("an input is a real address of its page, whatever the framework's placeholders", () => {
  const [orders, refunds] = list().items;
  const count = (page, path) => {
    const inputs = { a: { old: "/order-list", new: path } };
    return listProblems(list({ items: [{ ...orders, new: page, inputs }, refunds] }), { today: TODAY }).length;
  };
  for (const [page, path, isFine] of [
    ["/orders/[id]", "/orders/7?tab=a:b", true],
    ["/orders/[id]", "/orders", false],
    ["/orders/[id]", "/orders/7/8", false],
    ["ALL /api/orders", "PUT /api/orders", true],
    ["ALL /api/orders", "ALL /api/orders", false],
    ["/docs/[...slug]", "/docs/a/b", true],
    ["/docs/[...slug]", "/docs", false],
    ["/docs/[[...slug]]", "/docs", true],
    ["/orders/$id/rows", "/orders/7/rows", true],
    ["GET /api/orders/:id{[0-9]+}", "GET /api/orders/7", true],
    ["GET /api/orders/:id{[0-9]+}", "GET /api/orders/draft", false],
    ["GET /api/years/:year{[0-9]{4}}", "GET /api/years/2026", true],
    ["/orders/[id]", "/orders/..", false],
    ["/orders/[id]", "/orders/%2E%2e", false],
    ["GET /api/orders/:id{[0-9]+}?", "GET /api/orders/draft", false],
    ["GET /api/orders/:id{[^/]+}", "GET /api/orders/7", true],
    ["GET /api/orders/:id", "GET /api/orders/7/", false],
    ["/orders/[id]", "/orders/7/", true],
    ["GET /api/orders/:id?", "GET /api/orders", true],
    ["GET /api/orders/:id", "POST /api/orders/7", false],
    ["GET /api/files/*", "GET /api/files/a/b.png", true],
    ["/post-[id]", "/post-7", true],
    ["/post-[id]", "/page-7", false],
  ])
    equal(count(page, path) === 0, isFine, `${page} ${path}`);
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
    for (const key of ["id", "status", "app", "old", "new", "inputs", "parts", "controls"])
      equal(count({ items: [{ ...orders, [key]: value }, refunds] }) > 0, true, `${key}: ${shown}`);
    equal(count({ items: [value, orders] }) > 0, true, shown);
    for (const key of ["kind", "reason", "decided", "source", "text"])
      equal(count({ decisions: { dash: { ...dash, [key]: value } } }) > 0, true, `${key}: ${shown}`);
    for (const key of ["stage", "old", "apps", "outside", "refused", "failing", "items", "decisions"])
      equal(count({ [key]: value }) > 0, true, `${key}: ${shown}`);
  }
  equal(count({ old: { "old-shop": ["a".repeat(40)] } }) > 0, true);
  for (const errors of [{}, [["x"]], null, 1, [""]]) equal(count({ errors }) > 0, true, JSON.stringify(errors));
  equal(count({ decisions: { dash: { ...dash, source: "constructor:x.ts:1" } } }) > 0, true);
  equal(count({ items: [{ ...orders, status: "constructor" }, refunds] }) > 0, true);
});

test("a part is the same, accepted, empty or a failure, and nothing in between", () => {
  const rule = { id: "dash", ...dash };
  const none = { id: "none", kind: "no-data", reason: "No refunds exist." };
  const reading = (old, next, input = "") => ({ input, old: partText(old), new: partText(next) });
  const verdict = (old, next, rules) => comparePart([reading(old, next)], rules).verdict;
  equal(verdict("Total  5\n", "Total 5"), "same");
  equal(verdict("Total 0", "Total -", [rule]), "accepted");
  equal(verdict("Total 0", "Total -"), "different");
  equal(verdict("Total 0", "Total 7", [rule]), "different");
  equal(verdict("Total 5", "Total 5", [rule]), "different");
  equal(verdict("", ""), "different");
  equal(verdict("", "", [none]), "empty");
  equal(verdict("Total 5", "Total 5", [none]), "different");
  equal(comparePart([reading("5", "7")], [none]).differences.length, 1);
  equal(verdict("", "Total 5"), "different");
  equal(verdict([["", " "]], []), "different");
  equal(verdict([["", " "]], [[""]], [none]), "empty");
  equal(comparePart([reading([["", ""]], [], "a"), reading("5", "5", "b")]).verdict, "different");
  const both = [reading("Total 0", "Total -", "a"), reading("Total 5", "Total 5", "b")];
  equal(comparePart(both, [rule]).verdict, "accepted");
  equal(comparePart([reading("", "", "a"), reading("5", "5", "b")]).verdict, "same");
  deepEqual(comparePart([both[1], reading("7", "8", "a")]).differences, [{ input: "a", old: "7", new: "8" }]);
});

test("a value that moves into a blank cell or another row is a difference", () => {
  const isSame = (old, next) => partText(old) === partText(next);
  equal(isSame([["Pen", "", "5"]], [["Pen", "5", ""]]), false);
  equal(isSame([["Pen", "5"], ["Ink"]], [["Pen", "5", "Ink"]]), false);
  equal(isSame([["a | b"]], [["a", "b"]]), false);
  equal(isSame([["a", "¶", "b"]], [["a"], ["b"]]), false);
  equal(isSame([[" Pen \n x"]], [["Pen x"]]), true);
  equal(isSame([["", ""]], []), false);
  equal(isSame([["1"], []], [["1"], [""]]), false);
  throws(() => partText("Pen\t\t5"), /return a table as rows of cells/);
  throws(() => partText([["Pen", 5]]), /neither a text nor rows of cells/);
});

test("every difference in a part is shown", () => {
  const words = Array.from({ length: 40 }, (_, at) => `w${at}`);
  const next = words.with(3, "x").with(30, "y");
  deepEqual(changes(words.join(" "), next.join(" ")), [
    { old: "w0 w1 w2 w3 w4 w5 w6", new: "w0 w1 w2 x w4 w5 w6" },
    { old: "w27 w28 w29 w30 w31 w32 w33", new: "w27 w28 w29 y w31 w32 w33" },
  ]);
  const long = Array.from({ length: 4000 }, (_, at) => `q${at}`).join(" ");
  equal(changes(`same ${long} end`, `same ${long.replaceAll("q", "z")} end`).length, 1);
});

test("a control must be seen where the list says it is", () => {
  const result = (controls, old, next, input = "") => compareControls(controls, [{ input, old, new: next }]);
  equal(result({ Export: "ported" }, ["Export"], ["Export"]).verdict, "same");
  equal(result({ none: "ported" }, [], []).verdict, "same");
  equal(result({ Export: "ported", Print: "pending" }, ["Export", "Print"], ["Export"]).verdict, "pending");
  equal(result({ Print: "no-print" }, ["Print"], []).verdict, "same");
  for (const [controls, old, next, message] of [
    [{ Export: "ported" }, ["Export"], [], /1 in the old and 0 in the new app/],
    [{ Edit: "ported" }, ["Edit", "Edit"], ["Edit"], /2 in the old and 1 in the new app/],
    [{ Export: "ported" }, [], [], /not seen in either app/],
    [{ Export: "pending" }, [], [], /not seen in either app/],
    [{ Export: "pending" }, ["Export"], ["Export"], /set it to "ported"/],
    [{ Print: "no-print" }, ["Print"], ["Print"], /in both apps/],
    [{ none: "ported" }, ["Reload"], ["Reload"], /in the old and the new app, but not in the list/],
    [{ none: "ported" }, [], ["constructor"], /"constructor" is in the new app, but not in the list/],
  ]) {
    const { verdict, why } = result(controls, old, next);
    equal(verdict, "different");
    match(why, message);
  }
});

const API = {
  "apps/api/package.json": JSON.stringify({ dependencies: { hono: "1" } }),
  "apps/api/src/app.ts": `import { factory } from "#/factory.ts";
import { orderRoutes, rowRoutes } from "#/features/orders/routes.ts";
export const app = factory.createApp().get("/health", (c) => c.text("ok")).route("/api/orders", orderRoutes).route("/api/rows", rowRoutes);
`,
  "apps/api/src/features/orders/routes.ts": `import { factory } from "#/factory.ts";
const notes = factory.createApp().post("/", validate(), (c) => c.json(c.get("session")));
export const orderRoutes = factory.createApp().get("/", (c) => c.json([])).on(["PUT", "PATCH"], "/:id", (c) => c.json({})).route("/:id/notes", notes);
export const rowRoutes = factory.createApp().get("/", (c) => c.json([]));
`,
};
const ROUTES = [
  "GET /api/orders",
  "PUT /api/orders/:id",
  "PATCH /api/orders/:id",
  "POST /api/orders/:id/notes",
  "GET /api/rows",
];

test("API routes in the list are compared with the code, or a note says which are not", (t) => {
  const check = (routes, files = {}) => {
    const items = routes.map((route, at) => ({ id: `r${at}`, status: "new", app: "api", new: route, decision: "own" }));
    const own = { kind: "owner", reason: "New.", decided, source: "Owner" };
    const parity = list({ apps: ["api"], items, decisions: { own } });
    const notes = [];
    return { problems: parityProblems(shop(t, { parity, files: { ...API, ...files } }), notes), notes };
  };
  deepEqual(check(ROUTES), { problems: [], notes: [] });
  const wrong = check([...ROUTES.slice(1), "GET /api/gone"]).problems.join("\n");
  match(wrong, /Add the api route GET \/api\/orders to items/);
  match(wrong, /Fix the item for GET \/api\/gone; apps\/api has no such route/);
  const text = API["apps/api/src/features/orders/routes.ts"].replace('.on(["PUT", "PATCH"], "/:id"', ".get(PATH");
  const unread = check([...ROUTES, "GET /api/more"], { "apps/api/src/features/orders/routes.ts": text });
  deepEqual(unread.problems, []);
  const based = API["apps/api/src/features/orders/routes.ts"].replace(
    "createApp().get",
    'createApp().basePath("/x").get',
  );
  const other = { "apps/web/src/features/pay/routes.ts": "export const pay = 1;\n" };
  deepEqual(check(["GET /api/orders/x"], { "apps/api/src/features/orders/routes.ts": based }).problems, []);
  deepEqual(check(ROUTES, other).notes, []);
  const nested = `import { factory } from "#/factory.ts";
const v1 = factory.createApp().get("/api/rows/:id/", (c) => c.json({}));
const more = v1.get("/", (c) => c.json({}));
export default factory.createApp().get("/health", (c) => c.text("ok")).route("/v1", more);
`;
  const local = { "apps/api/src/app.ts": nested, "apps/api/src/features/orders/routes.ts": "" };
  deepEqual(check(["GET /v1/api/rows/:id/", "GET /v1"], local).problems, []);
  const helper = `${API["apps/api/src/app.ts"]}type OrderRouter = Hono;
const add = (router: OrderRouter) => router.get("/api/more", (c) => c.json({}));
`;
  deepEqual(check([...ROUTES, "GET /api/more"], { "apps/api/src/app.ts": helper }), { problems: [], notes: [] });
  const mounted = `import { Hono } from "hono";
type OrderRouter = Hono;
const addRows = (rows: OrderRouter) => rows.get("/rows", (c) => c.json([]));
function addOrders(router: OrderRouter) {
  router.get("/orders", (c) => c.json([]));
  addRows(router);
}
const v1 = new Hono();
const v2 = new Hono();
v1.get("/me", (c) => c.json({}));
addOrders(v1);
addOrders(v2);
export const app = new Hono().route("/v1", v1).route("/v2", v2);
`;
  const under = { "apps/api/src/app.ts": mounted, "apps/api/src/features/orders/routes.ts": "" };
  const paths = ["GET /v1/me", "GET /v1/orders", "GET /v1/rows", "GET /v2/orders", "GET /v2/rows"];
  deepEqual(check(paths, under), { problems: [], notes: [] });
  match(check(["orders"], { "apps/api/src/features/orders/routes.ts": text }).problems.join(), /as a method and path/);
  match(unread.notes.join(), /cannot read every route of apps\/api.+orders\/routes\.ts:3/);
});

test("done needs the proof of a full run of this list and these scripts", (t) => {
  const items = [list().items[0]];
  const parity = list({ stage: "done", items, keep: { Totals: "apps/web/e2e/orders.test.ts" } });
  const root = shop(t, { parity, files: { "apps/web/e2e/orders.test.ts": "" } });
  const dir = join(root, DIR);
  const prove = (proven) => writeFileSync(join(dir, "proof.json"), JSON.stringify({ checked: proofHash(dir, proven) }));
  const refused = /Run `node .+parity\.mjs` until all of it passes, and commit the proof\.json/;
  match(parityProblems(root).join(), refused);
  prove({ ...parity, stage: "porting", keep: {} });
  deepEqual(parityProblems(root), []);
  prove({ ...parity, outside: { "a.example.com": "x" } });
  match(parityProblems(root).join(), refused);
  prove(parity);
  deepEqual(parityProblems(root), []);
  writeFileSync(join(dir, "scripts/start.sh"), "node server.mjs\n");
  match(parityProblems(root).join(), refused);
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
  writeFileSync(join(root, DIR, "parity.json"), JSON.stringify(list({ items: [list().items[0]] })));
  match(parityEndProblems(root, porting).join(), /Put back the item for the old \/refunds/);
  const twice = [...list().items, { ...list().items[1], id: "refunds-admin", app: "admin" }];
  writeFileSync(join(root, DIR, "parity.json"), JSON.stringify(list({ items: twice })));
  const both = commit();
  writeFileSync(join(root, DIR, "parity.json"), JSON.stringify(list()));
  equal(parityEndProblems(root, both).length, 1);
  rmSync(join(root, DIR), { recursive: true });
  match(parityEndProblems(root, porting).join(), /Merge it with "stage": "done" first/);
  deepEqual(parityEndProblems(root, done), []);

  git("switch", "-qf", "--detach", porting);
  deepEqual(parityEndProblems(root, both), [], "an item the base added later is not missing here");
});

const SERVER = `import { createServer } from "node:http";
import { connect } from "node:net";
import { writeFileSync } from "node:fs";
const [name, file] = process.argv.slice(2);
let reads = 0;
const shell = process.env.INVENTED === undefined && process.env.GIVEN === "yes" ? "clean" : "leaked";
const outside = await fetch("https://api.example.com/pay").then(() => "sent", (error) => error.cause.code);
const raw = await new Promise((resolve) => connect(443, "203.0.113.7").once("error", (error) => resolve(error.code)));
const server = createServer(async (request, response) => {
  reads += 1;
  const total = name === "old" ? "Total 0" : "Total -";
  const path = request.url.slice(1);
  if (path === "broken") response.statusCode = 500;
  if (path === "gone") response.statusCode = 404;
  if (path === "moved") response.writeHead(302, { location: "denied" });
  if (path.startsWith("hop")) response.writeHead(Number(path.slice(3)), { location: "denied" });
  if (path === "denied" || path === "session") response.statusCode = 401;
  if (path === "logo") response.statusCode = 500;
  if (path === "guest") await fetch("http://" + request.headers.host + "/session");
  if (path === "form" && request.method === "POST") response.statusCode = 401;
  else if (path === "form") await fetch("http://" + request.headers.host + "/form", { method: "POST" });
  if (path === "icon") await fetch("http://" + request.headers.host + "/logo", { headers: { "sec-fetch-dest": "image" } });
  if (path === "late") fetch("https://late.example.com").catch(() => {});
  response.end({ shell, sorry: "Could not LOAD it", broken: "x", gone: "x", late: "x", denied: "Sign in", guest: "Sign in", form: "Sign in", icon: "Sign in", cell: "Error | Retry", orders: total, drift: name + (name === "old" ? reads : ""), wrong: name, guard: outside + " " + raw + " " + server.address().address }[path] ?? "");
});
server.listen(0, "0.0.0.0", () => writeFileSync(file, String(server.address().port)));
`;
const RUN = `import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { setTimeout as sleep } from "node:timers/promises";
import { runParity } from "@mapringg/jigo/parity";
const here = import.meta.dirname;
const origins = {};
async function start({ launch }) {
  for (const side of ["old", "new"]) {
    const file = join(tmpdir(), side + ".port");
    rmSync(file, { force: true });
    if (process.env.UNGUARDED !== side) launch(side, process.execPath, [join(here, "server.mjs"), side, file], { env: { GIVEN: "yes" } });
    while (process.env.UNGUARDED !== side && !(existsSync(file) && readFileSync(file, "utf8"))) await sleep(20);
    origins[side] = process.env.UNGUARDED === side ? "http://localhost:1" : "http://127.0.0.1:" + readFileSync(file, "utf8");
  }
  return origins;
}
async function read({ origin, path }) {
  return { parts: { table: await (await fetch(origin + path)).text() }, controls: [] };
}
await runParity(here, { start, read });
`;

function running(t, items, extra = {}, changes = {}) {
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
    refused: { "api.example.com": "Invented.", "203.0.113.7": "Invented." },
    ...changes,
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
      env: { ...process.env, TMPDIR: root, ...env },
      timeout: 30_000,
    });
  run.root = root;
  run.later = () =>
    new Promise((resolve) => {
      execFile(
        process.execPath,
        [join(root, DIR, "scripts/parity.mjs")],
        { env: { ...process.env, TMPDIR: root }, timeout: 30_000 },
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
  match(result.stdout, /3 same, 1 accepted, 0 empty, 0 pending, 0 different, 0 unreliable, 0 failed/);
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
  match(result.stdout, /4 same, 0 accepted, 0 empty, 0 pending, 1 different, 1 unreliable, 0 failed/);
  equal(run(["guard"]).status, 0);
  const unknown = run(["gone"]);
  equal(unknown.status, 1);
  match(unknown.stderr, /pass one ported item, or nothing for all: wrong, drift, guard/);
  const unguarded = run([], { UNGUARDED: "new" });
  equal(unguarded.status, 1);
  match(unguarded.stderr, /nothing answers at http:\/\/localhost:1, the new app's origin/);
});

test("an error or a refused address on both sides is never a match", (t) => {
  const paths = ["broken", "gone", "late", "sorry", "moved", "cell"];
  const run = running(
    t,
    paths.map((path) => [path, []]),
    {
      [`${DIR}/scripts/parity.mjs`]: RUN.replace(
        "table: await (await fetch(origin + path)).text()",
        "table: [[await (await fetch(origin + path)).text()]]",
      ),
    },
    { errors: ["Could not load", "Error | Retry"] },
  );
  const result = run();
  equal(result.status, 1);
  match(result.stdout, /broken:\n {2}read: failed, the old app answered 500 to GET \/broken/);
  match(result.stdout, /gone:\n {2}read: failed, the old app answered 404 to GET \/gone/);
  match(result.stdout, /late:\n {2}read: failed, the old app was refused late\.example\.com/);
  match(result.stdout, /sorry:\n {2}read: failed, table of the old app shows the error "Could not load"/);
  match(result.stdout, /moved:\n {2}read: failed, the old app answered 401 to GET \/denied/);
  match(result.stdout, /cell:\n {2}read: failed, table of the old app shows the error "Error \| Retry"/);
  match(result.stdout, /^0 same,/m);
  const calls = [
    ["guest", []],
    ["icon", []],
  ];
  const session = running(t, calls)();
  match(session.stdout, /guest:\n {2}read: failed, the old app answered 401 to GET \/session\nicon: same/);
  const form = running(t, [["form", []]], {}, { failing: { "POST /form": "Guests may not save." } })();
  match(form.stdout, /form: same/);
  equal(running(t, calls, {}, { failing: { "GET /session": "Guests have none." } })().status, 0);
  const thrower = RUN.replace(
    "return { parts",
    'if (path === "/denied") { await fetch(origin + path); throw new Error("no JSON"); }\n  return { parts',
  );
  const thrown = running(
    t,
    [
      ["denied", []],
      ["guard", []],
    ],
    { [`${DIR}/scripts/parity.mjs`]: thrower },
  )();
  match(thrown.stdout, /denied:\n {2}read: failed, the old app answered 401 to GET \/denied\nguard: same/);
  const early = running(t, [["guard", []]], {}, { refused: {} })();
  equal(early.status, 1);
  match(early.stdout, /Outside any page, the old app was refused api\.example\.com/);
});

test("a redirected request is followed with the method the browser and Node use", (t) => {
  const script = RUN.replace(
    "(await fetch(origin + path)).text()",
    '(await fetch(origin + path.split(" ")[1], { method: path.split(" ")[0] })).text()',
  );
  const hops = ["PUT 301 PUT", "PATCH 302 PATCH", "POST 302 GET", "PUT 303 GET", "HEAD 303 HEAD", "PUT 307 PUT"];
  const items = hops.map((hop) => {
    const [method, status] = hop.split(" ");
    const path = `${method} /hop${status}`;
    const id = `${method}-${status}`.toLowerCase();
    return { ...list().items[0], id, old: path, new: path, parts: { table: [] }, controls: { none: "ported" } };
  });
  const failing = Object.fromEntries(hops.map((hop) => [`${hop.split(" ")[2]} /denied`, "Guests may not."]));
  const { stdout } = running(t, [], { [`${DIR}/scripts/parity.mjs`]: script }, { items, failing })();
  for (const [at, hop] of hops.entries()) {
    const line = `${items[at].id}:\n  read: failed, the old app answered 401 to ${hop.split(" ")[2]} /denied`;
    equal(stdout.includes(line), true, stdout);
  }
});

test("the apps get nothing else from the shell, and their own output stays out of the result", (t) => {
  const noisy = `console.log("app noise");\nconsole.error("app noise");\n${SERVER}`;
  const run = running(
    t,
    [
      ["shell", []],
      ["wrong", []],
    ],
    { [`${DIR}/scripts/server.mjs`]: noisy },
  );
  const result = run([], { INVENTED: "yes" });
  const [, logs] = /The apps' own output is in (\S+)\./.exec(result.stderr);
  equal(result.status, 1);
  match(result.stdout, /shell: same/);
  equal(`${result.stdout}${result.stderr}`.includes("app noise"), false);
  match(readFileSync(join(logs, "old.log"), "utf8"), /app noise\napp noise/);
});

test("launch stops for an old app whose Node is too old", (t) => {
  const bin = tree(t, { node: "#!/bin/sh\necho v16.15.1\n" });
  chmodSync(join(bin, "node"), 0o755);
  const script = RUN.replace("launch(side, process.execPath,", 'launch(side, "node",').replace(
    'GIVEN: "yes"',
    `PATH: ${JSON.stringify(bin)}`,
  );
  const result = running(t, [["guard", []]], { [`${DIR}/scripts/parity.mjs`]: script })();
  equal(result.status, 1);
  match(
    result.stderr,
    /the old app would run on Node 16\.15, which is too old to guard; run it on Node 20\.6 or later/,
  );
});

test("a run asks for the controls of every page, as the check does", (t) => {
  const { controls: _, ...page } = list().items[0];
  const result = running(t, [], {}, { items: [{ ...page, parts: { table: [] } }] })();
  equal(result.status, 1);
  match(result.stderr, /List in controls every button, menu, link and pop-up/);
});

test("a run compares an API without controls", (t) => {
  const { controls: _, ...route } = list().items[0];
  const items = [{ ...route, id: "guard", app: "api", old: "/guard", new: "/guard", parts: { table: [] } }];
  const script = RUN.replace(", controls: []", "");
  const files = { ...API, [`${DIR}/scripts/parity.mjs`]: script };
  const result = running(t, [], files, { apps: ["api"], items })();
  match(result.stdout, /guard: same/, result.stderr);
  equal(result.status, 0);
});

test("a worker that read starts with the run's own settings stays guarded", (t) => {
  const script = RUN.replace(
    "  return { parts",
    `  const { Worker, SHARE_ENV } = await import("node:worker_threads");
  const worker = new Worker(join(here, "leaf.cjs"), { env: SHARE_ENV });
  await new Promise((resolve) => worker.once("exit", resolve));
  return { parts`,
  );
  const leaf = 'require("node:net").connect(443, "203.0.113.9").once("error", () => {});\n';
  const files = { [`${DIR}/scripts/parity.mjs`]: script, [`${DIR}/scripts/leaf.cjs`]: leaf };
  const result = running(t, [["guard", []]], files)();
  equal(result.status, 1);
  match(result.stdout, /guard:\n {2}read: failed, .+ was refused 203\.0\.113\.9/);
});

test("only a full passing run writes the proof, and a failing one removes it", (t) => {
  const run = running(t, [
    ["orders", ["dash"]],
    ["guard", []],
  ]);
  const file = join(run.root, DIR, "proof.json");
  equal(run(["guard"]).status, 0);
  equal(existsSync(file), false);
  equal(run().status, 0);
  const proof = JSON.parse(readFileSync(file, "utf8"));
  deepEqual([proof.same, proof.accepted, proof.checked.length], [3, 1, 64]);
  writeFileSync(join(run.root, DIR, "scripts/server.mjs"), SERVER.replace('"Total -"', '"Total 9"'));
  equal(run().status, 1);
  equal(existsSync(file), false);
});

test("an address refused while the apps stop, or a script changed during the run, gives no proof", (t) => {
  const late = `process.on("SIGTERM", () => fetch("https://late.example.com").catch(() => process.exit()));\n${SERVER}`;
  const stopping = running(t, [["guard", []]], { [`${DIR}/scripts/server.mjs`]: late });
  const result = stopping();
  equal(result.status, 1);
  match(result.stdout, /Outside any page, the old app was refused late\.example\.com/);
  const change = `import { appendFileSync } from "node:fs";\nappendFileSync(import.meta.dirname + "/other.mjs", "x");\n`;
  const changing = running(t, [["guard", []]], { [`${DIR}/scripts/server.mjs`]: change + SERVER });
  match(changing().stderr, /the scripts changed during the run/);
  for (const run of [stopping, changing]) equal(existsSync(join(run.root, DIR, "proof.json")), false);
});

test("each input of a page is read at its own address", (t) => {
  const input = (path) => ({ old: `/${path}`, new: `/${path}` });
  const items = [
    {
      ...list().items[0],
      old: "/:id",
      new: "/[id]",
      inputs: { first: input("guard"), second: input("wrong") },
      parts: { table: [] },
      controls: { none: "ported" },
    },
  ];
  const result = running(t, [], {}, { items })();
  equal(result.status, 1);
  match(result.stdout, /table: different, the texts differ\n {4}old second: "old"\n {4}new second: "new"/);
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
