import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { lint, lintEachUntyped, only } from "./lint.mjs";

const FEATURES = "apps/api/src/features";
const RULES = ["no-stray-mounts", "no-nested-paths", "no-loose-handlers", "no-on-error", "no-not-found"];
const refused = (reason) => `no-stray-mounts app.ts Mount routers at /api/<plural-kebab>; ${reason}.`;
const beside = "only an area with an oauth area beside it may mount at /";
const once = "mount the router from its routes.ts once, at /, when it holds fixed OAuth addresses";
const stops = (path) => `at /, its routes.ts may hold only fixed OAuth addresses, and ${path} is not one`;
const long = "await step();\n".repeat(12);
const routes = (chain) =>
  `import { factory } from "#/factory.ts";\nimport { store } from "#/features/oauth/routes.ts";\nexport const router = factory.createApp()${chain};\n`;
const MAIN = '.use("/oauth2/*", limit).get("/.well-known/oauth-authorization-server", answer)';
const get = (path) => `.get("${path}", factory.defineHandler(async (c) => c.body(null, 204)))`;

function app(mounts) {
  const imports = mounts.map(([area], index) => `import { router as r${index} } from "#/features/${area}/routes.ts";`);
  const chain = mounts.map(([, path], index) => `.route("${path}", r${index})`).join("");
  return `import { factory } from "#/factory.ts";\n${imports.join("\n")}\nexport const app = factory.createApp()${chain};\n`;
}

function repo(areas, mounts = Object.keys(areas).map((area) => [area, "/"])) {
  const files = Object.entries(areas).map(([area, chain]) => [`${FEATURES}/${area}/routes.ts`, routes(chain)]);
  return { "apps/api/src/app.ts": app(mounts), ...Object.fromEntries(files) };
}

const findingsIn = (result) =>
  RULES.flatMap((rule) =>
    only(result, rule).map(({ file, message }) => `${rule} ${file.replace(/^.*src\//, "")} ${message}`),
  );
const rulesIn = (lines) => [...new Set(lines.map((line) => line.split(" ").slice(0, 2).join(" ")))];
const findings = (t, ...args) => findingsIn(lint(t, repo(...args)));
const rulesFor = (...args) => rulesIn(findings(...args));
const isKept = (line) => !line.startsWith("no-nested-paths");

test("an oauth-<name> area beside oauth gets the OAuth exceptions", (t) => {
  deepEqual(
    findings(t, {
      oauth: `${MAIN}.get("/authorize", answer)`.replaceAll(
        "answer",
        "factory.defineHandler(async (c) => c.body(null, 204))",
      ),
      "oauth-sign-in": `.onError(fail).notFound(miss).use("/token", limit).post("/token", factory.defineHandler(async (c) => {\n${long}}))`,
      "oauth-revoke": '.use("/oauth2/revoke", limit, async (c) => c.body(null, 204))',
      "oauth-callback": get("/mcp-oauth/callback"),
    }),
    [],
  );
});

test("an oauth-<name> area with any other path gets no exception", (t) => {
  const oauth = MAIN.replace("answer", "factory.defineHandler(async (c) => c.body(null, 204))");
  const extra = `.onError(fail)${get("/authorize")}`;
  const others = [
    get("/reports"),
    get("/"),
    get("/:id"),
    '.use("/oauth2/*", limit)',
    '.use("/reports", limit)',
    '.route("/reports", reports)',
    ".get(path, factory.defineHandler(async (c) => c.body(null, 204)))",
    ".use(limit)",
    ".use(PATH, handler)",
    ".use(`/${name}/reports`, handler)",
    '.use("*", handler)',
  ];
  const mixed = lintEachUntyped(
    t,
    others.map((other) => repo({ oauth, "oauth-reports": extra + other })),
  );
  for (const [index, other] of others.entries())
    deepEqual(
      rulesIn(findingsIn(mixed[index])).filter(isKept),
      ["no-stray-mounts app.ts", "no-on-error features/oauth-reports/routes.ts"],
      other,
    );
  const chains = [
    [get("/reports"), stops("/reports")],
    ['.use("/oauth2/*", limit)', stops("/oauth2/*")],
    [".use(limit)", "write the path of .use() in its routes.ts as plain text"],
    ['.route("/authorize", inner)', "write its addresses directly in its routes.ts, without .route()"],
    ["", "write its addresses on factory.createApp() in its routes.ts"],
    [
      '.post("/oauth2/token", factory.defineHandler(async (c) => c.body(null, 204)))',
      "at /, /oauth2/token in its routes.ts works only in .use(), not in .post()",
    ],
  ];
  const alone = lintEachUntyped(
    t,
    chains.map(([chain]) => repo({ oauth, "oauth-reports": chain })),
  );
  for (const [index, [chain, reason]] of chains.entries())
    deepEqual(findingsIn(alone[index]).filter(isKept), [refused(reason)], chain);
});

test("an oauth-<name> area needs an oauth area beside it", (t) => {
  deepEqual(rulesFor(t, { "oauth-sign-in": get("/.well-known/oauth-authorization-server") }), [
    "no-stray-mounts app.ts",
    "no-nested-paths features/oauth-sign-in/routes.ts",
  ]);
  deepEqual(findings(t, { "oauth-sign-in": get("/authorize") }), [refused(beside)]);
});

test("a normal area whose name starts with oauth keeps the normal rules", (t) => {
  const oauth = MAIN.replace("answer", "factory.defineHandler(async (c) => c.body(null, 204))");
  const mounts = [
    ["oauth", "/"],
    ["oauth-apps", "/api/oauth-apps"],
  ];
  deepEqual(findings(t, { oauth, "oauth-apps": get("/") + get("/:id") }, mounts), []);
  deepEqual(rulesFor(t, { oauth, "oauth-apps": `.get("/", async (c) => {\n${long}})` }, mounts), [
    "no-loose-handlers features/oauth-apps/routes.ts",
  ]);
  const tokens = `.onError(fail).notFound(miss).post("/revoke", async (c) => {\n${long}})${get("/mcp-oauth/callback")}`;
  deepEqual(
    rulesFor(t, { oauth, "oauth-apps": tokens }, mounts),
    ["no-nested-paths", "no-loose-handlers", "no-on-error", "no-not-found"].map(
      (rule) => `${rule} features/oauth-apps/routes.ts`,
    ),
  );
  deepEqual(findings(t, { oauth, constructor: get("/") }, [["constructor", "/api/constructors"]]), []);
  const names = ["oauthapps", "my-oauth"];
  const named = lintEachUntyped(
    t,
    names.map((name) => repo({ oauth, [name]: get("/authorize") })),
  );
  for (const [index, name] of names.entries())
    deepEqual(rulesIn(findingsIn(named[index])), ["no-stray-mounts app.ts"], name);
  const paths = ["/.well-known", "/mcp-oauth", "/v1"];
  const mounted = lintEachUntyped(
    t,
    paths.map((path) =>
      repo({ oauth, "oauth-sign-in": get("/authorize") }, [
        ["oauth", "/"],
        ["oauth-sign-in", path],
      ]),
    ),
  );
  for (const [index, path] of paths.entries()) deepEqual(findingsIn(mounted[index]), [refused(once)], path);
});

test("two OAuth areas may not mount the same address", (t) => {
  const oauth = get("/authorize") + get("/.well-known/oauth-protected-resource");
  const repeat = (path, owner) => `no-stray-mounts app.ts Keep ${path} in one area; ${owner} already has it.`;
  deepEqual(
    findings(t, {
      oauth,
      "oauth-sign-in": '.post("/authorize", factory.defineHandler(async (c) => c.body(null, 204)))',
    }),
    [repeat("/authorize", "oauth")],
  );
  deepEqual(findings(t, { oauth, "oauth-a": get("/token"), "oauth-b": get("/token") }), [repeat("/token", "oauth-a")]);
  deepEqual(
    findings(t, { oauth: get("/callback"), "oauth-sign-in": get("/mcp-oauth/callback") }, [
      ["oauth", "/mcp-oauth"],
      ["oauth-sign-in", "/"],
    ]),
    [repeat("/mcp-oauth/callback", "oauth")],
  );
});

test("a value read from another routes.ts is not a route, and nested routes are not compared", (t) => {
  const oauth = '.route("/mcp-oauth", inner)';
  const files = { oauth, "oauth-token": `${get("/token")};\nexport const known = store.get("clients")` };
  const result = findings(t, files).concat(findings(t, { oauth: get("/authorize"), "oauth-v2": get("/token") }));
  deepEqual(result, []);
});

test("the message for a repeated address says why it belongs in one area", (t) => {
  const result = lint(t, {
    "apps/api/src/app.ts": app([
      ["oauth", "/"],
      ["oauth-x", "/"],
    ]),
    [`${FEATURES}/oauth/routes.ts`]: routes(get("/token")),
    [`${FEATURES}/oauth-x/routes.ts`]: routes(get("/token")),
  });
  deepEqual(
    only(result, "no-stray-mounts").map(({ full }) => full),
    ["Keep /token in one area; oauth already has it, because one address is easier to find and change in one area."],
  );
});

test("two routers of one oauth area are not compared with a split area", (t) => {
  const revoke = `${get("/revoke")};\nexport const root = factory.createApp()${get("/token")}`;
  for (const [first, second, path] of [
    ["/api/connections", "/", "/revoke"],
    ["/mcp-oauth", "/", "/revoke"],
  ]) {
    const files = {
      "apps/api/src/app.ts": `import { factory } from "#/factory.ts";
import { root, router } from "#/features/oauth/routes.ts";
import { router as part } from "#/features/oauth-x/routes.ts";
export const app = factory.createApp().route("${first}", router).route("${second}", root).route("/", part);
`,
      [`${FEATURES}/oauth/routes.ts`]: routes(revoke),
      [`${FEATURES}/oauth-x/routes.ts`]: routes(get(path)),
    };
    deepEqual(only(lint(t, files), "no-stray-mounts"), [], first);
  }
});

test("a split area cannot answer other paths through a wrapped router or another file", (t) => {
  const oauth = get("/.well-known/oauth-authorization-server");
  const wrapped = `;\nexport const wrapped = limitBody(router)${get("/reports")}`;
  deepEqual(
    findings(t, { oauth: '.get("/authorize", factory.defineHandler(answer))', "oauth-x": get("/token") + wrapped }),
    [refused(stops("/reports"))],
  );
  const app = `import { factory } from "#/factory.ts";
import { reports } from "#/features/oauth-x/service.ts";
export const app = factory.createApp().route("/", reports);
`;
  const files = {
    "apps/api/src/app.ts": app,
    [`${FEATURES}/oauth/routes.ts`]: routes(oauth),
    [`${FEATURES}/oauth-x/routes.ts`]: routes(get("/authorize")),
  };
  deepEqual(
    only(lint(t, files), "no-stray-mounts").map(({ message }) => `no-stray-mounts app.ts ${message}`),
    [refused(once)],
  );
});
