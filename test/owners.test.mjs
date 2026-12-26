import { deepEqual } from "node:assert/strict";
import { test } from "node:test";

import { ownerRules } from "../typescript/plugin/owners.mjs";
import { checkExamples, filesWith, lint, lintEachUntyped, only } from "./lint.mjs";

test("owners lets only owner files use what they own", (t) => {
  const result = lint(t, {
    "apps/web/src/lib/log.ts": "export const log = (message: string) => console.log(message);\n",
    "apps/web/src/features/task/task-log.ts": "export const log = (message: string) => console.log(message);\n",
    "apps/web/src/components/ui/dialog.tsx": 'import { useEffect } from "react";\nexport const use = useEffect;\n',
    "apps/web/src/features/task/task-effect.tsx": 'import { useEffect } from "react";\nexport const use = useEffect;\n',
    "apps/web/src/features/task/task-reexport.ts": 'export { useState } from "react";\n',
    "apps/web/src/features/task/task-client.ts": 'export { hc } from "hono/client";\n',
    "apps/web/src/features/task/task-namespace.tsx": 'import * as R from "react";\nexport const use = R.useEffect;\n',
    "apps/web/src/features/task/task-hook.tsx": 'import React from "react";\nexport const use = React.useState;\n',
    "apps/web/src/features/task/task-timer.ts": "export const later = () => window.setTimeout(() => 1, 1);\n",
    "apps/web/src/features/task/task-parse.ts": "export const parse = (text: string) => globalThis.JSON.parse(text);\n",
    "apps/web/src/features/task/task-fetch.ts": 'export const load = () => fetch("/api/tasks");\n',
    "apps/web/src/lib/api/client.ts": 'export const load = () => fetch("/api/tasks");\n',
    "apps/web/src/lib/task-link.ts":
      'import { taskHref } from "#/features/task/task-params";\nexport const link = taskHref;\n',
    "apps/web/src/app/(app)/tasks/page.tsx":
      'import { tasks } from "#/features/task/task-data.server";\nexport default function Page() { return tasks; }\n',
    "apps/web/src/app/(app)/page.tsx":
      'export default function Page(props: PageProps<"/">) { return props.searchParams; }\n',
    "apps/web/src/features/task/task-view.tsx": "export const read = (url: URL) => url.searchParams;\n",
    "apps/web/src/features/task/task-list.tsx": "export const tasks = 1;\n",
    "apps/web/src/features/task/task-list.test.tsx":
      'import { expect, test } from "vitest";\nimport { tasks } from "#/features/task/task-list";\ntest("x", async () => { await expect.poll(() => tasks).toBe(1); });\n',
    "apps/api/src/lib/env.ts": "export const port = process.env.PORT;\n",
    "apps/api/src/features/tasks/db.ts": 'import postgres from "postgres";\nexport const sql = postgres;\n',
    "apps/api/src/features/tasks/service.ts":
      'import postgres from "postgres";\nexport const sql = [postgres, process.env.PORT];\n',
    "apps/api/src/features/tasks/routes.ts":
      "export const handle = (app: { onError: (f: () => void) => void }) => app.onError(() => undefined);\n",
    "apps/api/src/app.ts":
      "export const handle = (app: { onError: (f: () => void) => void }) => app.onError(() => undefined);\n",
    "apps/api/src/middleware/public-routes.ts": 'export const publicRoutes = ["/api/*"];\n',
    "apps/email/package.json": JSON.stringify({ dependencies: { hono: "1.0.0" } }),
    "apps/api/src/features/oauth/routes.ts":
      "export const handle = (app: { onError: (f: () => void) => void }) => app.onError(() => undefined);\n",
    "apps/web/src/lib/api/session.ts": 'export const cookie = (h: Headers) => h.get("set-cookie");\n',
    "apps/web/src/features/task/task-cookie.ts": "export const cookies = (h: Headers) => h.getSetCookie();\n",
    "apps/web/src/features/task/task-forward.ts": 'export const name = "Set-Cookie";\n',
    "apps/email/src/features/mail/db.ts": 'export const load = () => fetch("https://mail.example");\n',
    "apps/liff/src/lib/env.ts": "export const url = import.meta.env.VITE_API_URL;\n",
    "apps/liff/src/features/task/task-api.ts": "export const url = import.meta.env.VITE_API_URL;\n",
  });
  deepEqual(filesWith(result, "owners"), [
    "apps/api/src/features/tasks/routes.ts",
    "apps/api/src/features/tasks/service.ts",
    "apps/email/src/features/mail/db.ts",
    "apps/liff/src/features/task/task-api.ts",
    "apps/web/src/app/(app)/tasks/page.tsx",
    "apps/web/src/features/task/task-client.ts",
    "apps/web/src/features/task/task-cookie.ts",
    "apps/web/src/features/task/task-effect.tsx",
    "apps/web/src/features/task/task-fetch.ts",
    "apps/web/src/features/task/task-forward.ts",
    "apps/web/src/features/task/task-hook.tsx",
    "apps/web/src/features/task/task-list.test.tsx",
    "apps/web/src/features/task/task-log.ts",
    "apps/web/src/features/task/task-namespace.tsx",
    "apps/web/src/features/task/task-parse.ts",
    "apps/web/src/features/task/task-reexport.ts",
    "apps/web/src/features/task/task-timer.ts",
    "apps/web/src/features/task/task-view.tsx",
    "apps/web/src/lib/task-link.ts",
  ]);
});

test("owners ignores a local binding that shadows a react namespace", (t) => {
  const result = lint(t, {
    "apps/web/src/features/task/task-shadow.tsx":
      'import * as R from "react";\nexport const node = R.createElement("div");\nexport function read(R: { useEffect: () => number }) { return R.useEffect(); }\n',
  });
  deepEqual(filesWith(result, "owners"), []);
});

test("owners bans built-in globals used bare and ignores a local binding with the same name", (t) => {
  const result = lint(t, {
    "apps/api/src/features/notes/notes-json.ts": "export const read = (text: string) => JSON.parse(text);\n",
    "apps/api/src/features/notes/notes-log.ts": "export const log = () => console.info(1);\n",
    "apps/api/src/features/notes/notes-intl.ts": "export const format = () => new Intl.NumberFormat();\n",
    "apps/api/src/features/notes/notes-timer.ts": "export const later = (run: () => void) => setTimeout(run, 1);\n",
    "apps/api/src/features/notes/notes-local.ts":
      "const JSON = { parse: (text: string) => text };\nexport const read = (text: string) => JSON.parse(text);\n",
  });
  deepEqual(filesWith(result, "owners"), [
    "apps/api/src/features/notes/notes-intl.ts",
    "apps/api/src/features/notes/notes-json.ts",
    "apps/api/src/features/notes/notes-log.ts",
    "apps/api/src/features/notes/notes-timer.ts",
  ]);
});

test("owners allows next/headers in a route only inside an exported generateMetadata", (t) => {
  const result = lint(t, {
    "apps/web/src/app/meta/page.tsx":
      'import { headers } from "next/headers";\nexport async function generateMetadata() {\n  return { title: (await headers()).get("host") };\n}\nexport default function Page() {\n  return null;\n}\n',
    "apps/web/src/app/mixed/page.tsx":
      'import { headers } from "next/headers";\nexport async function generateMetadata() {\n  return { title: (await headers()).get("host") };\n}\nexport default function Page() {\n  return <p>{String(headers)}</p>;\n}\n',
  });
  deepEqual(filesWith(result, "no-route-headers"), ["apps/web/src/app/mixed/page.tsx"]);
});

test("owners bans forwardRef in every UI app", (t) => {
  const result = lint(t, {
    "apps/web/src/components/ui/button.tsx":
      'import { forwardRef } from "react";\nexport const Button = forwardRef<HTMLButtonElement>((props, ref) => <button ref={ref} {...props} />);\n',
    "apps/web/src/components/ui/input.tsx":
      'import type { Ref } from "react";\nexport const Input = (props: { ref?: Ref<HTMLInputElement> }) => <input ref={props.ref} />;\n',
  });
  deepEqual(filesWith(result, "owners"), ["apps/web/src/components/ui/button.tsx"]);
});

test("owners confines UI primitive packages to components/ui in UI apps", (t) => {
  const result = lint(t, {
    "apps/web/src/components/ui/button.tsx": 'export { Button } from "@ui-sdk/react";\n',
    "apps/web/src/features/task/task-button.tsx": 'export { Button } from "@ui-sdk/react";\n',
    "apps/web/src/features/task/task-dialog.tsx": 'export { Dialog } from "@base-ui-components/react/dialog";\n',
    "apps/mobile/src/features/task/task-text.tsx": 'export { Text } from "@rn-primitives/slot";\n',
    "apps/api/src/features/tasks/view.ts": 'export { Button } from "@ui-sdk/react";\n',
    "apps/web/src/features/task/task-sdk.ts": 'export { client } from "ui-sdk";\n',
  });
  deepEqual(filesWith(result, "owners"), [
    "apps/mobile/src/features/task/task-text.tsx",
    "apps/web/src/features/task/task-button.tsx",
    "apps/web/src/features/task/task-dialog.tsx",
  ]);
});

test("owners lets an owner file's own test use what the owner owns", (t) => {
  const result = lint(t, {
    "apps/web/src/lib/log.ts": "export const log = (message: string) => console.log(message);\n",
    "apps/web/src/lib/log.test.ts": "export const spy = () => console.log;\n",
    "apps/web/src/lib/query.ts": 'export { QueryClient } from "@tanstack/react-query";\n',
    "apps/web/src/lib/query.test.ts": 'export { QueryClient } from "@tanstack/react-query";\n',
    "apps/web/src/components/boundary/section.tsx": 'export { Suspense } from "react";\n',
    "apps/web/src/components/boundary/section.test.tsx": 'export { Suspense } from "react";\n',
    "apps/web/src/lib/format.ts": "export const format = (n: number) => n.toLocaleString();\n",
    "apps/web/src/lib/format.test.ts": "export const format = (n: number) => n.toLocaleString();\n",
    "apps/web/src/lib/clock.ts": "export const now = () => 1;\n",
    "apps/web/src/lib/clock.test.ts": "export const spy = () => console.log;\n",
    "apps/web/src/features/task/log.ts": "export const log = 1;\n",
    "apps/web/src/features/task/log.test.ts": "export const spy = () => console.log;\n",
    "apps/api/src/features/tasks/db.ts": 'import postgres from "postgres";\nexport const sql = postgres;\n',
    "apps/api/src/features/tasks/db.test.ts": 'import postgres from "postgres";\nexport const sql = postgres;\n',
    "apps/api/src/lib/env.ts": "export const port = process.env.PORT;\n",
    "apps/api/src/lib/env.test.ts": "export const port = process.env.PORT;\n",
  });
  deepEqual(filesWith(result, "owners"), ["apps/web/src/features/task/log.test.ts", "apps/web/src/lib/clock.test.ts"]);
});

test("owners lets a database suite inherit its owner's permissions", (t) => {
  const mongoose = 'import mongoose from "mongoose";\nexport const db = mongoose;\n';
  const result = lint(t, {
    "apps/api/src/features/x/db.ts": mongoose,
    "apps/api/src/features/x/db.mongo.test.ts": mongoose,
    "apps/api/src/features/x/db.redis.test.ts": mongoose,
    "apps/api/src/features/x/service.ts": "export const run = 1;\n",
    "apps/api/src/features/x/service.mongo.test.ts": mongoose,
    "apps/web/src/lib/log.ts": "export const log = (message: string) => console.log(message);\n",
    "apps/web/src/lib/log.browser.test.ts": "export const spy = () => console.log;\n",
  });
  deepEqual(filesWith(result, "owners"), ["apps/api/src/features/x/service.mongo.test.ts"]);
});

test("owners flags only Set-Cookie reads that obtain the value", (t) => {
  const result = lint(t, {
    "apps/web/src/features/task/task-has.ts": 'export const has = (h: Headers) => h.has("set-cookie");\n',
    "apps/web/src/features/task/task-get.ts": 'export const get = (h: Headers) => h.get("set-cookie");\n',
  });
  deepEqual(filesWith(result, "owners"), ["apps/web/src/features/task/task-get.ts"]);
});

test("owners treats React.X like the named import", (t) => {
  const result = lint(t, {
    "apps/web/src/features/task/task-suspense.tsx":
      'import * as React from "react";\nexport const View = () => <React.Suspense fallback={null}><div /></React.Suspense>;\n',
    "apps/web/src/features/task/task-default.tsx":
      'import React from "react";\nexport const View = () => <React.Suspense fallback={null}><div /></React.Suspense>;\n',
    "apps/web/src/features/task/task-state.tsx":
      'import * as React from "react";\nexport const useOpen = () => React.useState(false);\n',
    "apps/web/src/features/task/task-fragment.tsx":
      'import * as React from "react";\nexport const View = () => <React.Fragment><div /></React.Fragment>;\n',
  });
  deepEqual(filesWith(result, "owners"), [
    "apps/web/src/features/task/task-default.tsx",
    "apps/web/src/features/task/task-state.tsx",
    "apps/web/src/features/task/task-suspense.tsx",
  ]);
});

test("owners lets only the cookie helper touch document.cookie", (t) => {
  const write = "export const write = (value: string) => {\n  document.cookie = value;\n};\n";
  const result = lint(t, {
    "apps/web/src/lib/cookie.browser.ts": write,
    "apps/web/src/features/task/task-cookie.ts": write,
    "apps/web/src/features/task/task-read.ts": "export const read = () => document.cookie;\n",
  });
  deepEqual(
    only(result, "owners")
      .map((item) => `${item.file} ${item.message}`)
      .sort(),
    [
      "apps/web/src/features/task/task-cookie.ts Read and write cookies through #/lib/cookie.browser.",
      "apps/web/src/features/task/task-read.ts Read and write cookies through #/lib/cookie.browser.",
    ],
  );
});

test("owners lets API tests reach an Express server and paths outside the typed client", (t) => {
  const result = lint(t, {
    "apps/api/src/lib/mcp/broker.ts": "export const broker = 1;\n",
    "apps/api/src/lib/mcp/broker.test.ts": [
      'import express from "express";',
      "",
      "const server = express().listen(0);",
      "export const token = () => fetch(`http://127.0.0.1:${String(server.address())}/token`);",
      "",
    ].join("\n"),
    "apps/api/src/app.ts": "export const app = { request: (path: string) => path };\n",
    "apps/api/src/app.test.ts": [
      'import { app } from "#/app";',
      "",
      'export const missing = () => app.request("/mcp");',
      'export const known = () => app.request("/.well-known/oauth-authorization-server");',
      "",
    ].join("\n"),
    "apps/api/src/features/tasks/routes.ts": "export const routes = 1;\n",
    "apps/api/src/features/tasks/routes.test.ts": [
      'import { app } from "#/app";',
      "",
      'export const list = () => app.request("/api/tasks");',
      'export const load = () => fetch("http://127.0.0.1/api/tasks");',
      "",
    ].join("\n"),
  });
  deepEqual(
    only(result, "owners")
      .map((item) => `${item.file} ${item.message}`)
      .sort(),
    [
      "apps/api/src/features/tasks/routes.test.ts Call /api routes through testClient().",
      "apps/api/src/features/tasks/routes.test.ts Call outside services through src/upstreams/<vendor>.ts.",
    ],
  );
});

test("owners allows shared server i18n in route files only", (t) => {
  const result = lint(t, {
    "apps/web/src/app/[lang]/page.tsx":
      'import { pageTitle } from "#/lib/i18n.server.ts"; export const generateMetadata = pageTitle("home");',
    "apps/web/src/app/[lang]/layout.tsx":
      'import { getLocale, getTranslator } from "#/lib/i18n.server"; export const locale = getLocale(getTranslator());',
    "apps/web/src/app/[lang]/template.tsx": 'export { pageTitle } from "#/lib/i18n.server.ts";',
    "apps/web/src/app/private/page.tsx": 'export { load } from "#/lib/data.server.ts";',
  });
  deepEqual(filesWith(result, "owners"), ["apps/web/src/app/private/page.tsx"]);
});

test("owners allows only Next runtime detection in web instrumentation", (t) => {
  const runtime = 'if (process.env.NEXT_RUNTIME === "nodejs") await import("./instrumentation-node.ts");';
  const result = lint(t, {
    "apps/web/src/instrumentation.ts": runtime,
    "apps/web/src/lib/instrumentation.ts": runtime,
    "apps/api/src/instrumentation.ts": runtime,
    "apps/web/src/features/task/task-runtime.ts": runtime,
    "apps/web/src/instrumentation-client.ts": "export const key = process.env.API_KEY;",
  });
  deepEqual(filesWith(result, "owners"), [
    "apps/api/src/instrumentation.ts",
    "apps/web/src/features/task/task-runtime.ts",
    "apps/web/src/instrumentation-client.ts",
    "apps/web/src/lib/instrumentation.ts",
  ]);
  deepEqual(
    filesWith(lint(t, { "apps/web/src/instrumentation.ts": "export const key = process.env.API_KEY;" }), "owners"),
    ["apps/web/src/instrumentation.ts"],
  );
});

test("owners allows env passthrough only in test utilities and fixtures", (t) => {
  const spread =
    'import { spawn } from "node:child_process"; export const child = spawn("pnpm", [], { env: { ...process.env, API_URL: "http://localhost" } });';
  const result = lint(t, {
    "apps/api/src/lib/broker.test-utils.ts": spread,
    "apps/web/src/lib/broker.fixture.tsx": spread,
    "apps/web/src/lib/broker.test-utils.mts": spread,
    "apps/api/src/lib/broker.ts": spread,
    "apps/api/src/lib/broker.test.ts": spread,
    "apps/api/src/lib/read.test-utils.ts": "export const key = process.env.API_KEY;",
    "apps/api/src/lib/read.fixture.ts": "export const env = process.env;",
  });
  deepEqual(filesWith(result, "owners"), [
    "apps/api/src/lib/broker.test.ts",
    "apps/api/src/lib/broker.ts",
    "apps/api/src/lib/read.fixture.ts",
    "apps/api/src/lib/read.test-utils.ts",
  ]);
});

test("owners allows API test fetch when the file starts a local HTTP server", (t) => {
  const local =
    'import { createMcpBrokerApp } from "#/lib/broker"; export const server = createMcpBrokerApp().listen(0); export const load = (path: string, broker: { url: string }, init: RequestInit) => fetch(new URL(path, broker.url), init);';
  const result = lint(t, {
    "apps/api/src/lib/broker.test-utils.ts": local,
    "apps/api/src/lib/broker.test.ts": local,
    "apps/api/src/lib/broker.fixture.ts": local,
    "apps/api/src/lib/broker.ts": local,
    "apps/web/src/lib/broker.test-utils.ts": local,
    "apps/api/src/lib/remote.test.ts": 'export const load = () => fetch("https://example.com");',
    "apps/api/src/lib/msw.test-utils.ts":
      'server.listen({ onUnhandledRequest: "error" }); export const load = () => fetch("https://example.com");',
  });
  deepEqual(filesWith(result, "owners"), [
    "apps/api/src/lib/broker.ts",
    "apps/api/src/lib/msw.test-utils.ts",
    "apps/api/src/lib/remote.test.ts",
    "apps/web/src/lib/broker.test-utils.ts",
  ]);
});

test("owners checks app request factories and static template paths", (t) => {
  const result = lint(t, {
    "apps/api/src/app.test.ts":
      'export const load = () => app.request(`/mcp`); export const missing = () => createApp().request("/mcp");',
    "apps/api/src/lib/api.test.ts": "export const load = () => createApp().request(`/api/tasks`);",
    "apps/api/src/lib/root.test.ts": 'export const load = () => app.request("/api");',
    "apps/api/src/lib/dynamic.test.ts": "export const load = (path: string) => createApp().request(`/${path}`);",
    "apps/api/src/lib/unknown.test.ts": "export const load = (path: string) => app.request(path);",
  });
  deepEqual(filesWith(result, "owners"), [
    "apps/api/src/lib/api.test.ts",
    "apps/api/src/lib/dynamic.test.ts",
    "apps/api/src/lib/root.test.ts",
    "apps/api/src/lib/unknown.test.ts",
  ]);
});

test("owners accepts shared URL params modules and keeps UI parsers centralized", (t) => {
  const query = "export const read = (url: URL) => new URLSearchParams(url.searchParams);\n";
  const result = lint(t, {
    "apps/web/src/lib/compare-params.ts": query,
    "apps/web/src/lib/auth/return-params.ts": query,
    "apps/web/src/lib/compare-params.test.ts": query,
    "apps/web/src/lib/compare-url.ts": query,
    "apps/web/src/components/compare/compare-link.tsx": query,
    "apps/web/src/features/search/search-params.ts": query,
  });
  deepEqual(filesWith(result, "owners"), [
    "apps/web/src/components/compare/compare-link.tsx",
    "apps/web/src/lib/compare-url.ts",
  ]);
});

test("owners allows the Next.js query hook only in the shared route params module", (t) => {
  const hook = 'import { useSearchParams } from "next/navigation";\nexport const useQuery = () => useSearchParams();\n';
  const result = lint(t, {
    "apps/web/src/lib/next-route-params.ts": hook,
    "apps/web/src/lib/search-params.ts": hook,
    "apps/web/src/features/search/search-params.ts": hook,
    "apps/web/src/components/search/search-view.tsx":
      'import { useSearchParams as useQuery } from "next/navigation";\nexport const useParams = () => useQuery();\n',
    "apps/web/src/components/search/search-panel.tsx":
      'import { useQuery } from "#/lib/next-route-params.ts";\nexport const useParams = () => useQuery();\n',
  });
  deepEqual(filesWith(result, "owners"), [
    "apps/web/src/components/search/search-view.tsx",
    "apps/web/src/features/search/search-params.ts",
    "apps/web/src/lib/search-params.ts",
  ]);
});

test("no part of an API imports an OpenAPI package or another validator", (t) => {
  const packages = [
    "hono/validator",
    "@hono/zod-validator",
    "@hono/standard-validator",
    "@hono/zod-openapi",
    "@hono/swagger-ui",
    "hono-openapi",
    "hono-openapi/zod",
    "@scalar/hono-api-reference",
  ];
  const files = Object.fromEntries(
    packages.map((name, index) => [`apps/api/src/lib/part${index}.ts`, `export * from "${name}";\n`]),
  );
  const result = lint(t, {
    ...files,
    "packages/shared/src/validate.ts": 'export { validator } from "hono-openapi";\n',
    "apps/api/src/factory.ts": 'export { OpenAPIHono } from "@hono/zod-openapi";\n',
    "apps/api/src/lib/fine.ts":
      'export { cors } from "hono/cors";\nexport { HTTPException } from "hono/http-exception";\n',
  });
  deepEqual(filesWith(result, "no-raw-validator"), [
    "apps/api/src/factory.ts",
    ...Object.keys(files),
    "packages/shared/src/validate.ts",
  ]);
});

test("factory.defineHandler is not imported around the factory", (t) => {
  const result = lint(t, {
    "apps/api/src/features/tasks/routes.ts": 'export { defineHandler } from "hono/handler";\n',
    "apps/api/src/factory.ts": 'export { createFactory } from "hono/factory";\n',
  });
  deepEqual(filesWith(result, "no-hono-factory"), ["apps/api/src/features/tasks/routes.ts"]);
});

const VERBS = new Set(
  "Add Await Build Call Catch Compose Define Derive Format Forward Import Keep Let Log Make Move Parse Pass Put Query Read Render Return Schedule Send Set Style Take Throw Update Use Validate Wrap Write".split(
    " ",
  ),
);

test("each owner message ends with one sentence that says what to write instead", () => {
  const statements = ["typescript", "web", "api"]
    .flatMap((layer) => Object.entries(ownerRules(layer)))
    .map(([name, rule]) => [name, rule.meta.docs.description.split(/(?<=\.)\s+(?=[A-Z])/).at(-1)])
    .filter(([, sentence]) => !VERBS.has(sentence.split(/\W/)[0]))
    .map(([name, sentence]) => `${name}: "${sentence}" should start with a verb in VERBS`);
  deepEqual(statements, []);
});

test("plain queries come only from the query module", (t) => {
  const plain = 'export { useQuery, useInfiniteQuery, useQueries } from "@tanstack/react-query";\n';
  const result = lint(t, {
    "apps/web/src/lib/query.ts": plain,
    "apps/liff/src/lib/query.ts":
      'import { useQuery } from "@tanstack/react-query";\nexport const usePlainQuery = useQuery;\n',
    "apps/web/src/features/task/task-search.ts": 'export { useQuery } from "#/lib/query.ts";\n',
    "apps/web/src/features/task/task-query.ts": plain,
    "apps/web/src/features/task/query.ts": plain,
    "apps/web/src/lib/search.ts": plain,
    "apps/web/src/lib/search/query.ts": plain,
  });
  deepEqual(filesWith(result, "no-non-suspense-query"), [
    "apps/web/src/features/task/query.ts",
    "apps/web/src/features/task/task-query.ts",
    "apps/web/src/lib/search.ts",
    "apps/web/src/lib/search/query.ts",
  ]);
});

test("query options live in a feature's or lib's queries file", (t) => {
  const options = 'export { queryOptions, infiniteQueryOptions } from "#/lib/query.ts";\n';
  const result = lint(t, {
    "apps/web/src/features/task/task-queries.ts": options,
    "apps/web/src/lib/booking-queries.ts": options,
    "apps/web/src/lib/booking.ts": options,
    "apps/web/src/lib/booking/booking-queries.ts": options,
    "apps/web/src/components/booking-queries.ts": options,
    "apps/web/src/features/task/task-list.ts": options,
  });
  deepEqual(filesWith(result, "no-stray-query-options"), [
    "apps/web/src/components/booking-queries.ts",
    "apps/web/src/features/task/task-list.ts",
    "apps/web/src/lib/booking.ts",
    "apps/web/src/lib/booking/booking-queries.ts",
  ]);
});

const EXAMPLES = {
  "no-app-request": {
    bad: {
      "apps/api/src/features/tasks/routes.test.ts": `import { expect, test } from "vitest";
  
  import { app } from "#/app";
  
  test("lists tasks", async () => {
    const response = await app.request("/api/tasks");
    expect(response.status).toBe(200);
  });
  `,
    },
    good: {
      "apps/api/src/features/tasks/routes.test.ts": `import { expect, test } from "vitest";
  
  import { testClient } from "#/lib/test-client";
  
  test("lists tasks", async () => {
    const response = await testClient().api.tasks.$get();
    expect(response.status).toBe(200);
  });
  `,
    },
  },
  "no-astro-env": {
    bad: {
      "apps/marketing/src/features/site/site-url.ts": `import { SITE_URL } from "astro:env/client";
  
  export const canonical = (path: string) => new URL(path, SITE_URL).href;
  `,
    },
    good: {
      "apps/marketing/src/lib/env.ts": `import { SITE_URL } from "astro:env/client";
  
  export const env = { siteUrl: SITE_URL };
  `,
      "apps/marketing/src/features/site/site-url.ts": `import { env } from "#/lib/env.ts";
  
  export const canonical = (path: string) => new URL(path, env.siteUrl).href;
  `,
    },
  },
  "no-client-refresh": {
    bad: {
      "apps/web/src/features/task/task-save.ts": `export const save = (router: { refresh: () => void }) => {
    router.refresh();
  };
  `,
    },
    good: {
      "apps/web/src/features/task/task-actions.ts": `import { updateTag } from "next/cache";
  
  export const saveAction = () => {
    updateTag("tasks");
  };
  `,
    },
  },
  "no-direct-ai": {
    bad: {
      "apps/api/src/features/notes/service.ts": `import { generateText } from "ai";
  
  export const summarise = generateText;
  `,
    },
    good: {
      "apps/api/src/features/notes/service.ts": `import { summarise as run } from "#/lib/ai.ts";
  
  export const summarise = run;
  `,
    },
  },
  "no-direct-console": {
    bad: {
      "apps/api/src/features/notes/service.ts": `export function saved(id: string) {
    console.info("saved", id);
  }
  `,
    },
    good: {
      "apps/api/src/features/notes/service.ts": `import { log } from "#/lib/log.ts";
  
  export function saved(id: string) {
    log.info("saved", { id });
  }
  `,
    },
  },
  "no-direct-db": {
    bad: {
      "apps/api/src/features/tasks/service.ts": `import postgres from "postgres";
  
  const sql = postgres();
  
  export const openTasks = () => sql\`select * from tasks where done = false\`;
  `,
    },
    good: {
      "apps/api/src/features/tasks/db.ts": `import postgres from "postgres";
  
  const sql = postgres();
  
  export const listOpenTasks = () => sql\`select * from tasks where done = false\`;
  `,
      "apps/api/src/features/tasks/service.ts": `import { listOpenTasks } from "#/features/tasks/db.ts";
  
  export const openTasks = () => listOpenTasks();
  `,
    },
  },
  "no-direct-fetch": {
    bad: {
      "apps/web/src/features/task/task-load.ts": `export const loadTasks = async () => (await fetch("/api/tasks")).json();
  `,
    },
    good: {
      "apps/web/src/lib/api/client.browser.ts": `import { createClient } from "api/client";
  
  export const browserClient = createClient("/");
  
  export { parseResponse as read } from "hono/client";
  `,
      "apps/web/src/features/task/task-load.ts": `import { browserClient, read } from "#/lib/api/client.browser.ts";
  
  export const loadTasks = () => read(browserClient.api.tasks.$get());
  `,
    },
  },
  "no-direct-intl": {
    bad: {
      "apps/web/src/features/notes/notes-date.ts": `export const noteDate = (date: Date) => date.toLocaleDateString();
  `,
    },
    good: {
      "apps/web/src/features/notes/notes-date.ts": `import { formatDate } from "#/lib/format.ts";
  
  export const noteDate = (date: Date) => formatDate(date);
  `,
    },
  },
  "no-direct-json": {
    bad: {
      "apps/api/src/features/notes/service.ts": `export const readNote = (text: string) => JSON.parse(text);
  `,
    },
    good: {
      "apps/api/src/features/notes/service.ts": `import { parseJson } from "#/lib/json.ts";
  
  export const readNote = (text: string) => parseJson(text);
  `,
    },
  },
  "no-direct-query": {
    bad: {
      "apps/web/src/features/task/task-queries.ts": `import { queryOptions } from "@tanstack/react-query";
  
  export const tasksQuery = queryOptions({ queryKey: ["tasks"], queryFn: async () => [] });
  `,
    },
    good: {
      "apps/web/src/lib/query.ts": `import { QueryClient } from "@tanstack/react-query";
  
  export { queryOptions, useSuspenseQuery } from "@tanstack/react-query";
  
  export const makeQueryClient = () => new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });
  `,
      "apps/web/src/features/task/task-queries.ts": `import { queryOptions } from "#/lib/query.ts";
  
  export const tasksQuery = queryOptions({ queryKey: ["tasks"], queryFn: async () => [] });
  `,
    },
  },
  "no-direct-timers": {
    bad: {
      "apps/web/src/features/notes/notes-save.ts": `export const later = (run: () => void) => setTimeout(run, 500);
  `,
    },
    good: {
      "apps/web/src/features/notes/notes-save.ts": `import { after } from "#/lib/timer.ts";
  
  export const later = (run: () => void) => after(500, run);
  `,
    },
  },
  "no-document-cookie": {
    bad: {
      "apps/web/src/features/task/task-theme.ts": `export const theme = () => document.cookie.split("; ").find((item) => item.startsWith("theme="));
  `,
    },
    good: {
      "apps/web/src/lib/cookie.browser.ts": `export const readCookie = (name: string) =>
    document.cookie
      .split("; ")
      .find((item) => item.startsWith(\`\${name}=\`))
      ?.slice(name.length + 1);
  `,
      "apps/web/src/features/task/task-theme.ts": `import { readCookie } from "#/lib/cookie.browser.ts";
  
  export const theme = () => readCookie("theme");
  `,
    },
  },
  "no-expect-poll": {
    bad: {
      "apps/web/src/features/notes/notes-save.test.ts": `import { expect, test } from "vitest";
  
  import { saved } from "#/features/notes/notes-save.ts";
  
  test("saves", async () => {
    await expect.poll(() => saved()).toBe(true);
  });
  `,
    },
    good: {
      "apps/web/src/features/notes/notes-save.test.ts": `import { expect, test } from "vitest";
  
  import { save } from "#/features/notes/notes-save.ts";
  
  test("saves", async () => {
    await expect(save()).resolves.toBe(true);
  });
  `,
    },
  },
  "no-expo-params": {
    bad: {
      "apps/mobile/src/features/task/task-view.ts": `import { useLocalSearchParams } from "expo-router";
  
  export const useTaskId = () => useLocalSearchParams<{ id: string }>().id;
  `,
    },
    good: {
      "apps/mobile/src/features/task/task-params.ts": `import { useLocalSearchParams } from "expo-router";
  import * as z from "zod/mini";
  
  const taskParamsSchema = z.object({ id: z.string() });
  
  export const useTaskParams = () => taskParamsSchema.parse(useLocalSearchParams());
  `,
      "apps/mobile/src/features/task/task-view.ts": `import { useTaskParams } from "#/features/task/task-params.ts";
  
  export const useTaskId = () => useTaskParams().id;
  `,
    },
  },
  "no-external-store": {
    bad: {
      "apps/web/src/features/task/task-status.tsx": `import { useSyncExternalStore } from "react";
  
  export function TaskStatus() {
    const online = useSyncExternalStore(
      (notify) => {
        addEventListener("online", notify);
        return () => removeEventListener("online", notify);
      },
      () => navigator.onLine,
    );
    return <p>{online ? "Online" : "Offline"}</p>;
  }
  `,
    },
    good: {
      "apps/web/src/lib/online.ts": `import { useSyncExternalStore } from "react";
  
  const subscribe = (notify: () => void) => {
    addEventListener("online", notify);
    return () => removeEventListener("online", notify);
  };
  
  export const useOnline = () => useSyncExternalStore(subscribe, () => navigator.onLine);
  `,
      "apps/web/src/features/task/task-status.tsx": `import { useOnline } from "#/lib/online.ts";
  
  export function TaskStatus() {
    return <p>{useOnline() ? "Online" : "Offline"}</p>;
  }
  `,
    },
  },
  "no-features-in-shared": {
    bad: {
      "apps/web/src/lib/links.ts": `import { taskHref } from "#/features/task/task-params.ts";
  
  export const links = [taskHref];
  `,
    },
    good: {
      "apps/web/src/lib/links.ts": `export const links = ["/"];
  `,
    },
  },
  "no-flatlist": {
    bad: {
      "apps/mobile/src/features/notes/note-list.tsx": `import { FlatList, Text } from "react-native";
  
  export const NoteList = ({ notes }: { notes: string[] }) => (
    <FlatList data={notes} renderItem={({ item }) => <Text>{item}</Text>} />
  );
  `,
    },
    good: {
      "apps/mobile/src/features/notes/note-list.tsx": `import { FlashList } from "@shopify/flash-list";
  import { Text } from "react-native";
  
  export const NoteList = ({ notes }: { notes: string[] }) => (
    <FlashList data={notes} renderItem={({ item }) => <Text>{item}</Text>} />
  );
  `,
    },
  },
  "no-focus-effect": {
    bad: {
      "apps/mobile/src/features/task/task-refresh.ts": `import { useFocusEffect } from "expo-router";
  
  export const useRefresh = useFocusEffect;
  `,
    },
    good: {
      "apps/mobile/src/features/task/task-refresh.ts": `import { useSuspenseQuery } from "#/lib/query";
  
  export const useRefresh = useSuspenseQuery;
  `,
    },
  },
  "no-forward-ref": {
    bad: {
      "apps/web/src/components/ui/button.tsx": `import { forwardRef } from "react";
  
  export const Button = forwardRef<HTMLButtonElement>((props, ref) => <button ref={ref} {...props} />);
  `,
    },
    good: {
      "apps/web/src/components/ui/button.tsx": `import type { Ref } from "react";
  
  export function Button(props: { ref?: Ref<HTMLButtonElement> }) {
    return <button ref={props.ref} />;
  }
  `,
    },
  },
  "no-hono-factory": {
    bad: {
      "apps/api/src/features/tasks/routes.ts": `import { createFactory } from "hono/factory";
  
  export const tasksRoutes = createFactory()
    .createApp()
    .get("/", (c) => c.json([]));
  `,
    },
    good: {
      "apps/api/src/factory.ts": `import { createFactory } from "hono/factory";
  
  export type AppEnv = { Variables: { requestId: string } };
  
  export const factory = createFactory<AppEnv>();
  `,
      "apps/api/src/features/tasks/routes.ts": `import { factory } from "#/factory.ts";
  
  export const tasksRoutes = factory.createApp().get("/", (c) => c.json([]));
  `,
    },
  },
  "no-import-meta-env": {
    bad: {
      "apps/liff/src/features/notes/notes-api.ts": `export const apiUrl = import.meta.env.VITE_API_URL;
  `,
    },
    good: {
      "apps/liff/src/features/notes/notes-api.ts": `import { env } from "#/lib/env.ts";
  
  export const apiUrl = env.VITE_API_URL;
  `,
    },
  },
  "no-keyboard-listener": {
    bad: {
      "apps/mobile/src/features/task/task-keyboard.ts": `import { Keyboard } from "react-native";
  
  export const listen = () => Keyboard.addListener("keyboardDidShow", () => 1);
  `,
    },
    good: {
      "apps/mobile/src/features/task/task-keyboard.ts": `export { KeyboardAvoidingView } from "react-native-keyboard-controller";
  `,
    },
  },
  "no-non-suspense-query": {
    bad: {
      "apps/web/src/features/task/task-list.tsx": `import { useQuery } from "@tanstack/react-query";
  
  import { tasksQuery } from "#/features/task/task-queries.ts";
  
  export function TaskList() {
    const { data, isPending } = useQuery(tasksQuery);
    if (isPending) return <p>Loading</p>;
    return <p>{data?.length}</p>;
  }
  `,
    },
    good: {
      "apps/web/src/features/task/task-list.tsx": `import { tasksQuery } from "#/features/task/task-queries.ts";
  import { useSuspenseQuery } from "#/lib/query.ts";
  
  export function TaskList() {
    const { data } = useSuspenseQuery(tasksQuery);
    return <p>{data.length}</p>;
  }
  `,
    },
  },
  "no-not-found": {
    bad: {
      "apps/api/src/features/tasks/routes.ts": `import { factory } from "#/factory";
  
  export const tasks = factory.createApp().notFound((c) => c.json({ error: "missing" }, 404));
  `,
    },
    good: {
      "apps/api/src/app.ts": `import { factory } from "#/factory";
  
  export const app = factory.createApp().notFound((c) => c.json({ error: "not_found" }, 404));
  `,
    },
  },
  "no-on-error": {
    bad: {
      "apps/api/src/features/tasks/routes.ts": `import { factory } from "#/factory";
  
  export const tasks = factory.createApp().onError((error, c) => c.json({ error: error.message }, 500));
  `,
    },
    good: {
      "apps/api/src/app.ts": `import { factory } from "#/factory";
  
  export const app = factory.createApp().onError((error, c) => c.json({ error: error.message }, 500));
  `,
    },
  },
  "no-process-env": {
    bad: {
      "apps/api/src/features/notes/service.ts": `export const apiKey = process.env.API_KEY;
  `,
    },
    good: {
      "apps/api/src/features/notes/service.ts": `import { env } from "#/lib/env.ts";
  
  export const apiKey = env.API_KEY;
  `,
    },
  },
  "no-raw-hono": {
    bad: {
      "apps/api/src/features/tasks/routes.ts": `import { Hono } from "hono";
  
  export const tasks = new Hono();
  `,
    },
    good: {
      "apps/api/src/features/tasks/routes.ts": `import { factory } from "#/factory";
  
  export const tasks = factory.createApp();
  `,
    },
  },
  "no-raw-primitives": {
    bad: {
      "apps/web/src/features/task/task-dialog.tsx": `import { Dialog } from "@base-ui-components/react/dialog";
  
  export function TaskDialog() {
    return <Dialog.Root />;
  }
  `,
    },
    good: {
      "apps/web/src/features/task/task-dialog.tsx": `import { Dialog } from "#/components/ui/dialog.tsx";
  
  export function TaskDialog() {
    return <Dialog />;
  }
  `,
    },
  },
  "no-raw-suspense": {
    bad: {
      "apps/web/src/app/tasks/page.tsx": `import { Suspense } from "react";
  
  import { TaskList } from "#/features/task/task-list.tsx";
  
  export default function Page() {
    return (
      <Suspense fallback={<p>Loading</p>}>
        <TaskList />
      </Suspense>
    );
  }
  `,
    },
    good: {
      "apps/web/src/app/tasks/page.tsx": `import { Section } from "#/components/boundary/section.tsx";
  import { TaskList } from "#/features/task/task-list.tsx";
  
  export default function Page() {
    return (
      <Section fallback={<p>Loading</p>}>
        <TaskList />
      </Section>
    );
  }
  `,
    },
  },
  "no-raw-validator": {
    bad: {
      "apps/api/src/features/tasks/routes.ts": `import { zValidator } from "@hono/zod-validator";
  
  export const check = zValidator;
  `,
    },
    good: {
      "apps/api/src/features/tasks/routes.ts": `import { factory } from "#/factory.ts";
  import { taskSchema } from "#/features/tasks/schema.ts";
  
  export const tasks = factory
    .createApp()
    .post("/", factory.defineHandler({ json: taskSchema })(async (c) => c.body(null, 204)));
  `,
    },
  },
  "no-rn-safe-area-view": {
    bad: {
      "apps/mobile/src/features/task/task-screen.ts": `export { SafeAreaView } from "react-native";
  `,
    },
    good: {
      "apps/mobile/src/features/task/task-screen.ts": `export { SafeAreaView } from "react-native-safe-area-context";
  `,
    },
  },
  "no-route-data": {
    bad: {
      "apps/web/src/app/page.tsx": `import { tasks } from "#/features/task/task-data.server";
  
  export default function Page() {
    return tasks;
  }
  `,
    },
    good: {
      "apps/web/src/app/page.tsx": `import { TaskList } from "#/features/task/task-list";
  
  export default function Page() {
    return <TaskList />;
  }
  `,
    },
  },
  "no-route-headers": {
    bad: {
      "apps/web/src/app/page.tsx": `import { headers } from "next/headers";
  
  export default async function Page() {
    return (await headers()).get("host");
  }
  `,
    },
    good: {
      "apps/web/src/app/page.tsx": `import { TaskList } from "#/features/task/task-list";
  
  export default function Page() {
    return <TaskList />;
  }
  `,
    },
  },
  "no-search-params": {
    bad: {
      "apps/web/src/features/task/task-filter.ts": `export const keyword = (url: URL) => url.searchParams.get("q") ?? "";
  `,
    },
    good: {
      "apps/web/src/features/task/task-params.ts": `import * as z from "zod/mini";
  
  const taskParamsSchema = z.object({ q: z.optional(z.string()) });
  
  export const parseTaskParams = (url: URL) => taskParamsSchema.parse({ q: url.searchParams.get("q") ?? undefined });
  `,
      "apps/web/src/features/task/task-filter.ts": `import { parseTaskParams } from "#/features/task/task-params.ts";
  
  export const keyword = (url: URL) => parseTaskParams(url).q ?? "";
  `,
    },
  },
  "no-set-cookie": {
    bad: {
      "apps/web/src/features/task/task-actions.ts": `export const sessionCookies = (response: Response) => response.headers.getSetCookie();
  `,
    },
    good: {
      "apps/web/src/lib/api/session.ts": `export const sessionCookies = (response: Response) =>
    response.headers.getSetCookie().filter((cookie) => cookie.startsWith("session="));
  `,
      "apps/web/src/features/task/task-actions.ts": `import { sessionCookies } from "#/lib/api/session.ts";
  
  export const forward = (response: Response) => sessionCookies(response);
  `,
    },
  },
  "no-stray-query-options": {
    bad: {
      "apps/web/src/features/task/task-list.tsx": `import { queryOptions, useSuspenseQuery } from "#/lib/query.ts";
  
  export function TaskList() {
    const { data } = useSuspenseQuery(queryOptions({ queryKey: ["tasks"], queryFn: async () => [] }));
    return <p>{data.length}</p>;
  }
  `,
    },
    good: {
      "apps/web/src/features/task/task-queries.ts": `import { queryOptions } from "#/lib/query.ts";
  
  export const tasksQuery = queryOptions({ queryKey: ["tasks"], queryFn: async () => [] });
  `,
      "apps/web/src/features/task/task-list.tsx": `import { tasksQuery } from "#/features/task/task-queries.ts";
  import { useSuspenseQuery } from "#/lib/query.ts";
  
  export function TaskList() {
    const { data } = useSuspenseQuery(tasksQuery);
    return <p>{data.length}</p>;
  }
  `,
    },
  },
  "no-stylesheet": {
    bad: {
      "apps/mobile/src/features/task/task-style.ts": `import { StyleSheet } from "react-native";
  
  export const styles = StyleSheet.create({ row: { padding: 4 } });
  `,
    },
    good: {
      "apps/mobile/src/features/task/task-style.ts": `export const row = "p-1";
  `,
    },
  },
  "no-test-timeout": {
    bad: {
      "apps/web/src/features/notes/notes-save.test.ts": `import { expect, test } from "vitest";
  
  jest.setTimeout(30_000);
  
  test("saves", () => {
    expect(1).toBe(1);
  });
  `,
    },
    good: {
      "apps/web/src/features/notes/notes-save.test.ts": `import { expect, test } from "vitest";
  
  test("saves", () => {
    expect(1).toBe(1);
  });
  `,
    },
  },
  "no-upstream-fetch": {
    bad: {
      "apps/api/src/features/tasks/service.ts": `export const loadTasks = async () => fetch("https://vendor.example/tasks");
  `,
    },
    good: {
      "apps/api/src/upstreams/vendor.ts": `export const loadTasks = async () => fetch("https://vendor.example/tasks", { signal: AbortSignal.timeout(5000) });
  `,
    },
  },
  "no-url-search-params": {
    bad: {
      "apps/web/src/features/task/task-filter.ts": `export const keyword = (search: string) => new URLSearchParams(search).get("q") ?? "";
  `,
    },
    good: {
      "apps/web/src/features/task/task-params.ts": `import * as z from "zod/mini";
  
  const taskParamsSchema = z.object({ q: z.optional(z.string()) });
  
  export const parseTaskParams = (search: string) =>
    taskParamsSchema.parse({ q: new URLSearchParams(search).get("q") ?? undefined });
  `,
      "apps/web/src/features/task/task-filter.ts": `import { parseTaskParams } from "#/features/task/task-params.ts";
  
  export const keyword = (search: string) => parseTaskParams(search).q ?? "";
  `,
    },
  },
  "no-use-effect": {
    bad: {
      "apps/web/src/features/task/task-title.tsx": `import { useEffect } from "react";
  
  export function TaskTitle(props: { title: string }) {
    useEffect(() => {
      document.title = props.title;
    }, [props.title]);
    return <h1>{props.title}</h1>;
  }
  `,
    },
    good: {
      "apps/web/src/features/task/task-title.tsx": `export function TaskTitle(props: { title: string }) {
    return <h1>{props.title}</h1>;
  }
  `,
    },
  },
  "no-use-search-params": {
    bad: {
      "apps/web/src/features/task/task-filter.tsx": `"use client";
  
  import { useSearchParams } from "next/navigation";
  
  export function TaskFilter() {
    return <p>{useSearchParams().get("q")}</p>;
  }
  `,
    },
    good: {
      "apps/web/src/app/tasks/page.tsx": `import { Section } from "#/components/boundary/section.tsx";
  import { TaskFilter } from "#/features/task/task-filter.tsx";
  import { parseTaskParams } from "#/features/task/task-params.ts";
  
  export default function Page({ searchParams }: PageProps<"/tasks">) {
    return (
      <Section fallback={null}>
        <TaskFilter params={searchParams.then(parseTaskParams)} />
      </Section>
    );
  }
  `,
      "apps/web/src/features/task/task-filter.tsx": `import { use } from "react";
  
  import type { TaskParams } from "#/features/task/task-params.ts";
  
  export function TaskFilter({ params }: { params: Promise<TaskParams> }) {
    return <p>{use(params).q}</p>;
  }
  `,
    },
  },
  "no-use-search": {
    bad: {
      "apps/liff/src/features/task/task-view.ts": `import { useSearch } from "@tanstack/react-router";
  
  export const useKeyword = () => useSearch({ strict: false }).q;
  `,
    },
    good: {
      "apps/liff/src/features/task/task-params.ts": `import { useSearch } from "@tanstack/react-router";
  
  export const useTaskParams = () => useSearch({ from: "/tasks" });
  `,
      "apps/liff/src/features/task/task-view.ts": `import { useTaskParams } from "#/features/task/task-params.ts";
  
  export const useKeyword = () => useTaskParams().q;
  `,
    },
  },
  "no-use-state": {
    bad: {
      "apps/web/src/features/task/task-view.tsx": `import { useState } from "react";
  
  export function TaskView() {
    const [open, setOpen] = useState(false);
    return <button onClick={() => setOpen(!open)}>{String(open)}</button>;
  }
  `,
    },
    good: {
      "apps/web/src/features/task/task-view.tsx": `import { useReducer } from "react";
  
  import { taskReducer } from "#/features/task/task-state.ts";
  
  export function TaskView() {
    const [state, dispatch] = useReducer(taskReducer, { open: false });
    return <button onClick={() => dispatch({ type: "toggle" })}>{String(state.open)}</button>;
  }
  `,
    },
  },
  "no-wait-for": {
    bad: {
      "apps/web/src/features/notes/notes-list.test.tsx": `import { render, screen, waitFor } from "@testing-library/react";
  import { expect, test } from "vitest";
  
  import { NotesList } from "#/features/notes/notes-list.tsx";
  
  test("lists notes", async () => {
    render(<NotesList />);
    await waitFor(() => expect(screen.getByRole("list")).toBeVisible());
  });
  `,
    },
    good: {
      "apps/web/src/features/notes/notes-list.test.tsx": `import { render, screen } from "@testing-library/react";
  import { expect, test } from "vitest";
  
  import { NotesList } from "#/features/notes/notes-list.tsx";
  
  test("lists notes", async () => {
    render(<NotesList />);
    expect(await screen.findByRole("list")).toBeVisible();
  });
  `,
    },
  },
};

test("each owner rule fails its bad example and passes its good one", async (t) => {
  const results = lintEachUntyped(
    t,
    Object.values(EXAMPLES).flatMap(({ bad, good }) => [bad, good]),
  );
  for (const [index, name] of Object.keys(EXAMPLES).entries())
    await t.test(name, () => checkExamples(name, results[index * 2], results[index * 2 + 1]));
});
