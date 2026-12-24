import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { lint, only } from "./lint.mjs";

const FEATURES = "apps/api/src/features";
const RULES = ["no-stray-mounts", "no-nested-paths", "no-loose-handlers", "no-on-error", "no-not-found"];
const PART =
  "Mount this router at /api/<plural-kebab>, or at / when an oauth area is beside it and every path in it is a fixed OAuth address, such as /authorize.";
const long = "await step();\n".repeat(12);
const routes = (chain) =>
  `import { factory } from "#/factory.ts";\nexport const router = factory.createApp()${chain};\n`;
const MAIN = '.use("/oauth2/*", limit).get("/.well-known/oauth-authorization-server", answer)';
const get = (path) => `.get("${path}", async (c) => c.json({}, 200))`;

function app(mounts) {
  const imports = mounts.map(([area], index) => `import { router as r${index} } from "#/features/${area}/routes.ts";`);
  const chain = mounts.map(([, path], index) => `.route("${path}", r${index})`).join("");
  return `import { factory } from "#/factory.ts";\n${imports.join("\n")}\nexport const app = factory.createApp()${chain};\n`;
}

function findings(t, areas, mounts = Object.keys(areas).map((area) => [area, "/"])) {
  const files = Object.entries(areas).map(([area, chain]) => [`${FEATURES}/${area}/routes.ts`, routes(chain)]);
  const result = lint(t, { "apps/api/src/app.ts": app(mounts), ...Object.fromEntries(files) });
  return RULES.flatMap((rule) =>
    only(result, rule).map(({ file, message }) => `${rule} ${file.replace(/^.*src\//, "")} ${message}`),
  );
}
const rulesFor = (...args) => [...new Set(findings(...args).map((line) => line.split(" ").slice(0, 2).join(" ")))];

test("an oauth-<name> area beside oauth gets the OAuth exceptions", (t) => {
  deepEqual(
    findings(t, {
      oauth: `${MAIN}.get("/authorize", answer)`.replaceAll("answer", "async (c) => c.json({}, 200)"),
      "oauth-sign-in": `.onError(fail).notFound(miss).use(limit).post("/token", async (c) => {\n${long}})`,
      "oauth-revoke": '.use("/oauth2/revoke", limit, async (c) => c.body(null, 204))',
      "oauth-callback": get("/mcp-oauth/callback"),
    }),
    [],
  );
});

test("an oauth-<name> area with any other path gets no exception", (t) => {
  const oauth = MAIN.replace("answer", "async (c) => c.json({}, 200)");
  const extra = `.onError(fail)${get("/authorize")}`;
  for (const other of [
    get("/reports"),
    get("/"),
    get("/:id"),
    '.use("/oauth2/*", limit)',
    '.use("/reports", limit)',
    '.route("/reports", reports)',
    ".get(path, async (c) => c.json({}, 200))",
  ])
    deepEqual(
      rulesFor(t, { oauth, "oauth-reports": extra + other }).filter((line) => !line.startsWith("no-nested-paths")),
      ["no-stray-mounts app.ts", "no-on-error features/oauth-reports/routes.ts"],
      other,
    );
  deepEqual(findings(t, { oauth, "oauth-reports": get("/reports") }), [`no-stray-mounts app.ts ${PART}`]);
  deepEqual(findings(t, { oauth, "oauth-reports": ".use(limit)" }), [`no-stray-mounts app.ts ${PART}`]);
});

test("an oauth-<name> area needs an oauth area beside it", (t) => {
  deepEqual(rulesFor(t, { "oauth-sign-in": get("/.well-known/oauth-authorization-server") }), [
    "no-stray-mounts app.ts",
    "no-nested-paths features/oauth-sign-in/routes.ts",
  ]);
});

test("a normal area whose name starts with oauth keeps the normal rules", (t) => {
  const oauth = MAIN.replace("answer", "async (c) => c.json({}, 200)");
  const mounts = [
    ["oauth", "/"],
    ["oauth-apps", "/api/oauth-apps"],
  ];
  deepEqual(findings(t, { oauth, "oauth-apps": get("/") + get("/:id") }, mounts), []);
  deepEqual(rulesFor(t, { oauth, "oauth-apps": `.get("/", async (c) => {\n${long}})` }, mounts), [
    "no-loose-handlers features/oauth-apps/routes.ts",
  ]);
  for (const name of ["oauthapps", "my-oauth"])
    deepEqual(rulesFor(t, { oauth, [name]: get("/authorize") }), ["no-stray-mounts app.ts"], name);
  for (const path of ["/.well-known", "/mcp-oauth", "/v1"])
    deepEqual(
      findings(t, { oauth, "oauth-sign-in": get("/authorize") }, [
        ["oauth", "/"],
        ["oauth-sign-in", path],
      ]),
      [`no-stray-mounts app.ts ${PART}`],
      path,
    );
});

test("two OAuth areas may not mount the same address", (t) => {
  const oauth = get("/authorize") + get("/.well-known/oauth-protected-resource");
  const repeat = (path, owner) => `no-stray-mounts app.ts Keep ${path} in one area; ${owner} already has it.`;
  deepEqual(findings(t, { oauth, "oauth-sign-in": '.post("/authorize", async (c) => c.json({}, 200))' }), [
    repeat("/authorize", "oauth"),
  ]);
  deepEqual(findings(t, { oauth, "oauth-a": get("/token"), "oauth-b": get("/token") }), [repeat("/token", "oauth-a")]);
  deepEqual(
    findings(t, { oauth: get("/callback"), "oauth-sign-in": get("/mcp-oauth/callback") }, [
      ["oauth", "/mcp-oauth"],
      ["oauth-sign-in", "/"],
    ]),
    [repeat("/mcp-oauth/callback", "oauth")],
  );
});
