import { only } from "./lint.mjs";

const head =
  'import { describeRoute } from "hono-openapi";\nimport { factory } from "#/factory";\nimport { v } from "#/lib/validate";\n';

const long = Array.from({ length: 10 }, (_, index) => `    const a${index} = ${index};`).join("\n");
export const ROUTES = {
  "apps/api/src/features/tasks/routes.ts": `${head}export const tasks = factory
  .createApp()
  .get("/", describeRoute({}), async (c) => c.json([], 200))
  .get("/current", describeRoute({}), async (c) => c.json({}, 200))
  .get("/live", describeRoute({}), async (c) => streamSSE(c, async () => c.json({})))
  .post("/:id/archive", describeRoute({}), v("json", {}), async (c) => c.json(c.req.valid("json"), 201));
`,
  "apps/api/src/features/users/routes.ts": `${head}const app = factory.createApp();
app.get("/users/:id/x", async (c) => c.json([]));
app.patch("/:id", describeRoute({}), async (c) => {
${long}
  return c.json(await c.req.json(), 200);
});
export const users = app;
`,
  "apps/api/src/features/notes/routes.ts": `${head}export const notes = factory
  .createApp()
  .get("/", describeRoute({}), async (ctx) => ctx.json([]))
  .delete("/:id", async (ctx) => ctx.body(null, 204));
`,
  "apps/api/src/features/webhooks/routes.ts": `${head}export const webhooks = factory
  .createApp()
  .post("/line", describeRoute({}), async (c) => c.json({ body: await c.req.text() }, 200));
`,
  "apps/api/src/features/files/routes.ts": `${head}const cache = new Map();
export const files = factory
  .createApp()
  .get("/:id", describeRoute({}), async (c) => c.body(cache.get("x")))
  .post("/", describeRoute({}), v("form", {}), async (c) => c.json(c.req.valid("form"), 201))
  .post("/upload", describeRoute({}), bodyLimit({ maxSize: 1 }), v("form", {}), async (c) => c.body(null, 204))
  .get(\`/\${"x"}\`, describeRoute({}), async (c) => c.json({}, 200))
  .all("/any", describeRoute({}), async (c) => c.json({}, 200))
  .head("/", describeRoute({}), async (c) => c.body(null, 200))
  .get("/:id/comments", describeRoute({}), async (c) => c.json([], 200));
`,
  "apps/api/src/features/oauth/routes.ts": `${head}export const oauth = factory
  .createApp()
  .onError((error, c) => c.json({ error: "server_error" }, 500))
  .post("/token", describeRoute({}), async (c) => {
${long}
    return c.json({ access_token: "x" }, 200);
  });
`,
  "apps/api/src/upstreams/vendor.ts": "export const parse = async (response: Response) => response.json();\n",
  "apps/api/src/middleware/guard.ts":
    'import { createMiddleware } from "hono/factory";\nexport const guard = createMiddleware(async (c) => c.json({}));\n',
  "apps/api/src/app.ts": `import { openAPIRouteHandler } from "hono-openapi";
import { factory } from "#/factory";
import { tasks } from "#/features/tasks/routes";
import { env } from "#/lib/env";
const base = factory.createApp().route("/api/tasks", tasks).route("/api/v1/users", tasks);
export const app = env.NODE_ENV === "development" ? base.get("/api/openapi.json", openAPIRouteHandler(base)) : base;
export const leaked = base.get("/api/docs", openAPIRouteHandler(base));
export const inverted = env.NODE_ENV !== "development" ? base.get("/api/spec", openAPIRouteHandler(base)) : base;
export const named = env.NODE_ENV === "development-like" && openAPIRouteHandler(base);
`,
};

export const OAUTH = {
  "apps/api/src/features/oauth/routes.ts": `import express from "express";
import { describeRoute } from "hono-openapi";
import { factory } from "#/factory";
import { router } from "#/lib/mcp/router";
const broker = express();
broker.use(router);
broker.get("/mcp-oauth/callback", (req, res) => res.json({ code: req.query }));
export { broker };
export const oauth = factory
  .createApp()
  .get("/.well-known/oauth-authorization-server", describeRoute({}), async (c) => c.json({}, 200))
  .get("/.well-known/oauth-protected-resource/mcp", describeRoute({}), async (c) => c.json({}, 200))
  .get("/authorize", describeRoute({}), async (c) => c.json({}, 200))
  .post("/token", describeRoute({}), async (c) => c.json({}, 200))
  .post("/register", describeRoute({}), async (c) => c.json({}, 201))
  .post("/revoke", describeRoute({}), async (c) => c.body(null, 204))
  .get("/mcp-oauth/callback", describeRoute({}), async (c) => c.json({}, 200));
`,
  "apps/api/src/app.ts": `import { factory } from "#/factory";
import { oauth } from "#/features/oauth/routes";
import { tasks } from "#/features/tasks/routes";
export const app = factory.createApp().route("/api/tasks", tasks).route("/", oauth).route("/.well-known", oauth);
export const bad = factory.createApp().route("/", tasks).route("/.well-known", tasks);
`,
};

export const found = (result, rule) =>
  only(result, rule)
    .map((item) => `${item.file}: ${item.message}`)
    .sort();
