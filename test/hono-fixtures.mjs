import { only } from "./lint.mjs";

const head =
  'import { factory } from "#/factory";\nimport { idSchema, itemSchema, uploadSchema } from "#/features/tasks/schema";\n';

const long = Array.from({ length: 10 }, (_, index) => `    const a${index} = ${index};`).join("\n");
export const ROUTES = {
  "apps/api/src/features/tasks/routes.ts": `${head}export const tasks = factory
  .createApp()
  .get("/", factory.defineHandler({ response: itemSchema })(async () => []))
  .get("/current", factory.defineHandler({ response: itemSchema })(async () => ({})))
  .get("/live", factory.defineHandler(async (c) => streamSSE(c, async () => c.body({}))))
  .post(
    "/:id/archive",
    factory
      .defineHandler({ param: idSchema, json: itemSchema, response: itemSchema })(async (c, { json }) => json)
      .respondWith((c, value) => c.json(value, 201)),
  );
`,
  "apps/api/src/features/users/routes.ts": `${head}const app = factory.createApp();
app.get("/users/:id/x", async (c) => c.json([]));
app.patch("/:id", factory.defineHandler({ param: idSchema, response: itemSchema })(async (c) => {
${long}
  return await c.req.json();
}));
export const users = app;
`,
  "apps/api/src/features/notes/routes.ts": `${head}export const notes = factory
  .createApp()
  .get("/", factory.defineHandler(async (ctx) => ctx.json([])))
  .delete("/:id", factory.defineHandler({ param: idSchema })(async (ctx) => ctx.body(null, 204)));
`,
  "apps/api/src/features/webhooks/routes.ts": `${head}export const webhooks = factory
  .createApp()
  .post("/line", factory.defineHandler({ response: itemSchema })(async (c) => ({ body: await c.req.text() })));
`,
  "apps/api/src/features/files/routes.ts": `${head}const cache = new Map();
export const files = factory
  .createApp()
  .get("/:id", factory.defineHandler({ param: idSchema })(async (c) => c.body(cache.get("x"))))
  .post("/", factory.defineHandler({ form: uploadSchema })(async (c) => c.body(null, 204)))
  .post(
    "/upload",
    factory.defineHandler({ form: uploadSchema })(bodyLimit({ maxSize: 1 }), async (c) => c.body(null, 204)),
  )
  .post("/avatar", bodyLimit({ maxSize: 1 }), factory.defineHandler({ form: uploadSchema })(async (c) => c.body(null, 204)))
  .get(\`/\${"x"}\`, factory.defineHandler(async (c) => c.body(null, 204)))
  .all("/any", factory.defineHandler(async (c) => c.body(null, 204)))
  .head("/", factory.defineHandler(async (c) => c.body(null, 200)))
  .query("/search", factory.defineHandler(async (c) => c.body(null, 204)))
  .get("/:id/comments", factory.defineHandler({ param: idSchema, response: itemSchema })(async () => []));
`,
  "apps/api/src/features/oauth/routes.ts": `${head}export const oauth = factory
  .createApp()
  .onError((error, c) => c.json({ error: "server_error" }, 500))
  .post("/token", factory.defineHandler(async (c) => {
${long}
    return c.redirect("/", 302);
  }));
`,
  "apps/api/src/upstreams/vendor.ts": "export const parse = async (response: Response) => response.json();\n",
  "apps/api/src/middleware/guard.ts":
    'import { factory } from "#/factory";\nexport const guard = factory.defineMiddleware(async (c) => c.json({}));\n',
  "apps/api/src/app.ts": `import { factory } from "#/factory";
import { tasks } from "#/features/tasks/routes";
export const app = factory
  .createApp()
  .get("/health", factory.defineHandler((c) => c.text("ok", 200)))
  .route("/api/tasks", tasks)
  .route("/api/v1/users", tasks);
`,
};

export const OAUTH = {
  "apps/api/src/features/oauth/routes.ts": `import express from "express";
import { factory } from "#/factory";
import { router } from "#/lib/mcp/router";
const broker = express();
broker.use(router);
broker.get("/mcp-oauth/callback", (req, res) => res.json({ code: req.query }));
export { broker };
export const oauth = factory
  .createApp()
  .get("/.well-known/oauth-authorization-server", factory.defineHandler(async (c) => answerApp(c.req.raw)))
  .get("/.well-known/oauth-protected-resource/mcp", factory.defineHandler(async (c) => answerApp(c.req.raw)))
  .get("/authorize", factory.defineHandler(async (c) => answerApp(c.req.raw)))
  .post("/token", factory.defineHandler(async (c) => answerApp(c.req.raw)))
  .post("/register", factory.defineHandler(async (c) => answerApp(c.req.raw)))
  .post("/revoke", factory.defineHandler(async (c) => c.body(null, 204)))
  .get("/mcp-oauth/callback", factory.defineHandler(async (c) => answerApp(c.req.raw)));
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
