import { expect, test } from "vitest";

import config from "../../config/oxlint.config.ts";
import plugin from "../../src/rules/index.ts";
import {
  API,
  filesIn,
  inOrder,
  inRepo,
  layoutProblems,
  lint,
  uses,
  WEB,
} from "./repo.ts";

const IMAGE = `FROM oven/bun:${Bun.version}-alpine AS build
WORKDIR /repo
COPY bun.lock bunfig.toml package.json ./
COPY apps/web/package.json apps/web/
RUN bun install --frozen-lockfile
COPY . .
RUN bun run --filter web build

FROM oven/bun:${Bun.version}-alpine
COPY --from=build /repo/apps/web/dist dist
ENV NODE_ENV=production PORT=3000 TZ=UTC
USER bun
CMD ["bun", "dist/serve.js"]
`;

const COMMIT = "0123456789abcdef0123456789abcdef01234567";

const deployWith = (action: string, limit = "    timeout-minutes: 5\n") =>
  `jobs:\n  a:\n    runs-on: ubuntu-latest\n${limit}    steps:\n      - uses: ./a\n      - name: A\n        uses: ${action}\n`;

test.each([
  [
    "a call to a service in a shared package",
    "packages/shared/src/rates.ts",
    'export const rates = async () => fetch("https://rates.test");\n',
    "Call an outside service",
  ],
  [
    "a third package",
    "packages/tokens/src/colors.ts",
    "export const a = 1;\n",
    "The layout has no place for",
  ],
  [
    "React in the shared code",
    "packages/shared/src/press.ts",
    'import { useRef } from "react";\n',
    "Put code that uses React in packages/ui",
  ],
  [
    "a launcher that starts nothing",
    ".claude/skills/verify-shop/scripts/app.ts",
    "export const a = 1;\n",
    "Start the apps with await runApp",
  ],
  [
    "a launcher with its own build option",
    ".claude/skills/verify-shop/scripts/app.ts",
    'await runApp({ options: { built: { type: "boolean" } } });\n',
    "Delete this option",
  ],
  [
    "a launcher with a build option",
    ".claude/skills/verify-shop/scripts/app.ts",
    'await runApp({ options: { "build": { type: "boolean" } } });\n',
    "Delete this option",
  ],
  [
    "a launcher with its own server",
    ".claude/skills/verify-shop/scripts/app.ts",
    "Bun.serve({ fetch: () => new Response() });\nawait runApp({});\n",
    "Name this server as a service of runApp",
  ],
  [
    "a launcher with its own process",
    ".claude/skills/verify-shop/scripts/app.ts",
    'import { spawn } from "node:child_process";\nspawn("redis-server");\nawait runApp({});\n',
    "Name this program as a service of runApp",
  ],
  [
    "a server under another name",
    ".claude/skills/verify-shop/scripts/proxy.ts",
    'import { createServer as make } from "node:http";\nexport const signedIn = make();\n',
    "Export const signedIn",
  ],
  [
    "a server of a whole import under another name",
    ".claude/skills/verify-shop/scripts/proxy.ts",
    'import * as nodeHttp from "node:http";\nexport const signedIn = nodeHttp.createServer();\n',
    "Export const signedIn",
  ],
  [
    "a server of a default import under another name",
    ".claude/skills/verify-shop/scripts/app.ts",
    'import nodeNet from "node:net";\nnew nodeNet.Server().listen(3000);\nawait runApp({});\n',
    "Name this server as a service of runApp",
  ],
  [
    "a server of Bun under another name",
    ".claude/skills/verify-shop/scripts/services/line.ts",
    'import * as bun from "bun";\nbun.serve({ fetch: () => new Response() });\nexport const answers = {};\n',
    "Export const answers",
  ],
  [
    "a fake without answers",
    ".claude/skills/verify-shop/scripts/services/line.ts",
    "export const users = {};\n",
    "Export const answers",
  ],
  [
    "a sign-in with its own server",
    ".claude/skills/verify-shop/scripts/proxy.ts",
    'import http from "node:http";\nexport const signedIn = http.createServer();\n',
    "Export const signedIn",
  ],
  [
    "a fake with its own server",
    ".claude/skills/verify-shop/scripts/services/line.ts",
    "Bun.serve({ fetch: () => new Response() });\n",
    "Export const answers",
  ],
  [
    "a launcher with its options in a variable",
    ".claude/skills/verify-shop/scripts/app.ts",
    'const options = { dev: { type: "boolean" } } as const;\nawait runApp({ options });\n',
    "Delete this option",
  ],
  [
    "a launcher with its options marked as const",
    ".claude/skills/verify-shop/scripts/app.ts",
    'await runApp({ options: { built: { type: "boolean" } } as const });\n',
    "Delete this option",
  ],
  [
    "a launcher with a process of a whole import",
    ".claude/skills/verify-shop/scripts/app.ts",
    'import cp from "node:child_process";\ncp.spawn("redis-server");\nawait runApp({});\n',
    "Name this program as a service of runApp",
  ],
  [
    "a fake with its own process",
    ".claude/skills/verify-shop/scripts/services/line.ts",
    'Bun.spawn(["example"]);\nexport const answers = {};\n',
    "Name this program as a service of runApp",
  ],
  [
    "a new Server",
    ".claude/skills/verify-shop/scripts/services/line.ts",
    'import http from "node:http";\nnew http.Server().listen(3000);\nexport const answers = {};\n',
    "Export const answers",
  ],
  [
    "a script that ends without an error",
    "scripts/count.ts",
    "process.exit(1);\n",
    "Throw an Error that says what is wrong",
  ],
  [
    "a script that takes a file module apart",
    "scripts/count.ts",
    'import { readFileSync } from "node:fs";\n',
    "Import it whole",
  ],
  [
    "a script that asks for its own address",
    "scripts/count.ts",
    'const data = new URL("data", import.meta.url);\n',
    "Use import.meta.dirname",
  ],
] as const)("refuses %s", async (...[, path, text, message]) => {
  expect.hasAssertions();
  await expect(lint({ [path]: text })).resolves.toContain(message);
});

test("the example has no problems", async () => {
  expect.hasAssertions();
  await expect(lint({})).resolves.toBe("");
});

test("leaves correct code alone", async () => {
  expect.hasAssertions();
  const found = await lint({
    [`${API}/repositories/ai.ts`]:
      'import { createOpenAI } from "@ai-sdk/openai";\nimport { streamText } from "ai";\nimport { send } from "#/repositories/gateway.ts";\nexport function streamAnswer(prompt: string) {\n  return streamText({ model: createOpenAI({ fetch: send })("a"), prompt });\n}\n',
    [`${API}/repositories/gateway.ts`]:
      'import { askOutside } from "#/lib/outside.ts";\nexport async function send(url: string) {\n  return askOutside(url, { timeoutMs: 5000 });\n}\n',
    [`${API}/services/chats.ts`]:
      'import { answer } from "#/services/chats/answer.ts";\nexport async function ask() {\n  return answer("a");\n}\n',
    [`${API}/services/chats/answer.ts`]:
      'import { z } from "zod";\nimport { streamAnswer } from "#/repositories/ai.ts";\nexport const prompt = z.string();\nexport const answer = async (text: string) => streamAnswer(prompt.parse(text));\n',
    "packages/ui/src/components/save-button.tsx":
      'import { usePress } from "#/hooks/use-press.ts";\nexport function SaveButton() {\n  return usePress();\n}\n',
    "packages/shared/src/query.ts":
      'import { DetailedError } from "hono/client";\nexport const isRefused = (error: unknown) => error instanceof DetailedError;\n',
    [`${API}/services/prices.ts`]:
      "const round = Math.round;\nexport function total(price: number) {\n  return round(price);\n}\n",
    [`${API}/routes/tags.test.ts`]:
      'test("a", ({ clock }) => {\n  clock(0);\n  Date.now();\n});\n',
    [`${WEB}/components/ui/clock.tsx`]:
      'export function Clock() {\n  return [iso.toISOString().slice(11, 19), iso.toISOString().slice(0, 19), iso.toISOString().split("T")[1]];\n}\n',
    [`${WEB}/components/ui/time.tsx`]:
      'export function Time() {\n  const [, time] = iso.toISOString().split("T");\n  return time;\n}\n',
    [`${WEB}/lib/format.ts`]: `export const bangkokDay = (now: number) =>
  new Date(now + BANGKOK_OFFSET_MS).toISOString().slice(0, 10);
export const isCalendarDay = (value: string) =>
  dayDate(value).toISOString().slice(0, 10) === value;
export const addDays = (day: string, days: number) =>
  new Date(dayDate(day).getTime() + days * DAY_MS).toISOString().slice(0, 10);
export const shiftMonth = (date: Date, months: number) =>
  new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + months, 1))
    .toISOString()
    .slice(0, 10);
`,
    [`${WEB}/lib/kept.ts`]:
      'writeStored("local", "sessionIdleTimeout", String(sessionIdleSeconds));\n',
    [`${WEB}/components/interfaces/notes/note-close.tsx`]:
      'import { Button } from "@repo/ui/button";\n\nexport function NoteClose() {\n  return <Button />;\n}\n',
    [`${WEB}/components/ui/long.tsx`]: `export function Long() {\n${"  a();\n".repeat(198)}}\n`,
  });
  expect(found).toBe("");
});

test("refuses a file the layout has no place for, and names the places", async () => {
  expect.hasAssertions();
  const found = await lint({
    [`${API}/features/notes.ts`]: "export const a = 1;\n",
  });
  expect(found).toContain("The layout has no place for");
  expect(found).toContain("repositories/{resource}.ts");
});

test("the check sees what the linter cannot", async () => {
  expect.hasAssertions();
  const drop = "ALTER TABLE notes DROP COLUMN title;";
  const problems = await inRepo(
    {
      "notes.txt": "a",
      [`${API}/routes/tags.ts`]: "",
      [`${API}/tools/tags.ts`]: "",
    },
    async () => {
      await Bun.write("apps/api/migrations/0001.sql", drop);
      await Bun.$`git add -A && git -c user.name=a -c user.email=a@example.com commit -qm b`;
      return layoutProblems("HEAD~1");
    },
  );
  expect(problems.join("\n")).toContain("no place for notes.txt");
  expect(problems.join("\n")).toContain("Add apps/api/src/tools/tags.test.ts");
  expect(problems.join("\n")).not.toContain("routes/tags.test.ts");
  expect(problems.join("\n")).toContain(
    "Add a column or table and stop using the old one",
  );
});

test("no workflow runs end-to-end tests", async () => {
  expect.hasAssertions();
  const problems = await inRepo(
    {
      ".github/workflows/deploy-prod.yml": "run: e2e run\n",
      ".github/workflows/deploy.yml": "name: E2E run\n",
      ".github/workflows/nightly.yml": "run: a\n",
    },
    layoutProblems,
  );
  expect(
    problems.filter((problem) => problem.includes("workflows/")),
  ).toStrictEqual([
    expect.stringContaining("deploy-prod.yml: Run this by hand"),
    expect.stringContaining("no place for .github/workflows/nightly.yml"),
  ]);
});

test.each([
  ["the shared pattern", "", "", []],
  ["a comment", "WORKDIR /repo", "# why\nWORKDIR /repo", ["Delete the comm"]],
  ["another user", "USER bun", "USER web", ["USER bun", "Use the user bun"]],
  ["no user", "USER bun\n", "", ["starts with USER bun"]],
  ["a new user", "ENV", "RUN adduser -S web\nENV", ["Use the user bun"]],
  ["a health check", "USER", "HEALTHCHECK CMD true\nUSER", ["Delete this"]],
  ["no time zone", " TZ=UTC", "", ["Add TZ=UTC"]],
  ["no NODE_ENV", "NODE_ENV=production ", "", ["Add NODE_ENV=production"]],
  [
    "all code first",
    "RUN bun in",
    "COPY . .\nRUN bun in",
    ["Copy only package"],
  ],
  [
    "a package's code first",
    "RUN bun in",
    "COPY packages packages\nRUN bun in",
    ["Copy only package"],
  ],
])("an image with %s", async (...[, from, to, wanted]) => {
  expect.hasAssertions();
  const problems = await inRepo(
    {
      "apps/web/Dockerfile": IMAGE.replace(from, to),
      ".dockerignore": "*\n!apps\n**/.*\n",
    },
    layoutProblems,
  );
  expect(
    problems.filter((problem) => /Dockerfile|dockerignore/u.test(problem)),
  ).toStrictEqual(
    wanted.map((words) => expect.stringContaining(words) as unknown),
  );
});

test("a list of what stays out of an image is refused", async () => {
  expect.hasAssertions();
  const problems = await inRepo(
    { ".dockerignore": "node_modules\n.env\n" },
    layoutProblems,
  );
  expect(
    problems.filter((problem) => problem.includes(".dockerignore")),
  ).toStrictEqual([
    expect.stringContaining("Start with a line that is only *"),
    expect.stringContaining("Add a line that starts with **/.*"),
  ]);
});

test.each([
  ["a full commit", deployWith(`a/b@${COMMIT} # v1.2.3`), []],
  ["a version", deployWith("a/b@v1"), ["by its full commit"]],
  ["a short commit", deployWith("a/b@0123abc"), ["by its full commit"]],
  ["no time limit", deployWith(`a/b@${COMMIT}`, ""), ["Add timeout-minutes"]],
])("a workflow with %s", async (_name, text, wanted) => {
  expect.hasAssertions();
  const problems = await inRepo(
    { ".github/workflows/deploy.yml": text },
    layoutProblems,
  );
  expect(
    problems.filter((problem) => problem.includes("deploy.yml")),
  ).toStrictEqual(
    wanted.map((words) => expect.stringContaining(words) as unknown),
  );
});

test("the verify skill holds only its launcher and fakes named after real services", async () => {
  expect.hasAssertions();
  const skill = ".claude/skills/verify-notes";
  const good = {
    [`${skill}/scripts/app.ts`]: "",
    [`${skill}/scripts/proxy.ts`]: "",
    [`${skill}/scripts/services/notes.ts`]: "",
    ".codex/skills/verify-notes": "a",
  };
  const bad = [
    `${skill}/scripts/project/line.ts`,
    `${skill}/scripts/services/line.ts`,
  ];
  const problems = await inRepo(
    { ...good, ...Object.fromEntries(bad.map((file) => [file, "a"])) },
    layoutProblems,
  );
  const wrong = problems.filter((problem) => problem.includes("skills/"));
  expect(filesIn(wrong)).toStrictEqual(bad);
  expect(wrong.join("\n")).toContain("Add apps/{api}/src/repositories/line.ts");
});

test("a project cannot lose the files and lines that run its checks", async () => {
  expect.hasAssertions();
  await expect(inRepo({}, layoutProblems)).resolves.toStrictEqual([]);
  const files = [
    ".github/dependabot.yml",
    ".github/workflows/audit.yml",
    ".github/workflows/ci.yml",
    "apps/api/bunfig.toml",
    "bunfig.toml",
    "test-settings.json",
  ];
  const lost = await inRepo({}, async () => {
    await Bun.$`rm ${files}`;
    return layoutProblems();
  });
  expect(lost).toHaveLength(files.length);
  expect(lost.join("\n")).toContain("package.json: Add bunfig.toml.");
  const empty = await inRepo(
    Object.fromEntries(
      [...files, "package.json"].map((file) => [file, "[test]\n"]),
    ),
    layoutProblems,
  );
  expect(
    empty.filter((problem) => problem.includes("Add a line that starts with")),
  ).toHaveLength(9);
});

test("an app is known by what it is built with, not by its name", async () => {
  expect.hasAssertions();
  const problems = await inRepo(
    {
      "apps/orders/package.json": uses("hono"),
      "apps/orders/src/app.ts": "",
      "apps/orders/src/repositories/bank.ts": "",
      "apps/shop/package.json": uses("hono", "@tanstack/react-start"),
      "apps/shop/src/start.ts": "",
      "apps/till/package.json": uses("hono", "@tanstack/react-router"),
      "apps/till/src/start.ts": "",
      "apps/phone/package.json": uses("hono", "expo"),
      "apps/phone/src/app/index.tsx": "",
      "apps/docs/package.json": uses("astro"),
      "apps/docs/src/pages/index.astro": "",
      "apps/none/package.json": '{ "devDependencies": { "astro": "1.0.0" } }',
      "apps/two/package.json": uses("@tanstack/react-start", "expo"),
      "apps/two/src/start.ts": "",
      "apps/nested/package.json":
        '{ "config": { "dependencies": { "hono": "1" } }, "dependencies": { "expo": "1" } }',
      "apps/nested/src/app/index.tsx": "",
      ".claude/skills/verify-a/scripts/services/bank.ts": "",
      ".claude/skills/verify-a/scripts/services/post.ts": "",
    },
    layoutProblems,
  );
  const wrong = problems.filter((problem) =>
    /orders|shop|till|phone|docs|none|two|nested|skills/u.test(problem),
  );
  expect(filesIn(wrong)).toStrictEqual([
    ".claude/skills/verify-a/scripts/services/post.ts",
    "apps/none/package.json",
    "apps/till/src/start.ts",
    "apps/two/package.json",
    "apps/two/src/start.ts",
  ]);
  expect(wrong.join("\n")).toContain(
    "The layout has no place for apps/none/package.json.",
  );
});

test("a package depends on no app", async () => {
  expect.hasAssertions();
  const problems = await inRepo(
    {
      "packages/ui/package.json":
        '{ "dependencies": {\n"@repo/shared": "workspace:*",\n"@repo/api": "workspace:*"\n} }\n',
    },
    layoutProblems,
  );
  expect(problems.join("\n")).toContain("never an app");
  await expect(
    inRepo(
      {
        "packages/ui/package.json":
          '{ "dependencies": { "@repo/shared": "workspace:*" } }\n',
      },
      layoutProblems,
    ),
  ).resolves.toStrictEqual([]);
});

test("a page template uses the JSON helpers", async () => {
  expect.hasAssertions();
  const template = "apps/marketing/src/pages/data.astro";
  const problems = await inRepo(
    { [template]: "<script set:html={JSON.stringify({ a: 1 })} />\n" },
    layoutProblems,
  );
  expect(problems.join("\n")).toContain(
    `${template}: Use parseJson(schema, text)`,
  );
});

test("no script or workflow pays for AI answers", async () => {
  expect.hasAssertions();
  const problems = await inRepo(
    {
      "package.json": '{ "scripts": { "evals": "bun evals.ts --spend" } }\n',
      "scripts/evals.sh": "bun evals.ts --spend\n",
      ".github/workflows/deploy.yml": "run: bun evals.ts --spend\n",
      ".claude/skills/evals/scripts/run.ts": "bun evals.ts --spend\n",
      ".claude/skills/verify-a/scripts/app.ts":
        "await $`bun evals.ts --spend`;\n",
    },
    layoutProblems,
  );
  expect(
    problems.filter((problem) => problem.includes("pays for AI")),
  ).toHaveLength(5);
});

test("scripts are TypeScript without a first line for the shell", async () => {
  expect.hasAssertions();
  const problems = await inRepo(
    {
      "scripts/count.mjs": "",
      "scripts/data/fill.js": "",
      "scripts/count.d.ts": "",
      "scripts/total.ts": "#!/usr/bin/env bun\n",
      "scripts/fine.ts": "",
      "scripts/report.sh": "#!/bin/sh\n",
      ".claude/skills/verify-a/scripts/app.mjs": "",
      ".claude/skills/restore/scripts/run.mjs": "",
    },
    layoutProblems,
  );
  expect(
    inOrder(problems.filter((problem) => /scripts\//u.test(problem))).map(
      (problem) => problem.replace(/(?<=: (?:\w+ ){2}\w+)\b[^]*/u, ""),
    ),
  ).toStrictEqual([
    ".claude/skills/restore/scripts/run.mjs: Write this in",
    ".claude/skills/verify-a/scripts/app.mjs: Write this in",
    "scripts/count.d.ts: Write this in",
    "scripts/count.mjs: Write this in",
    "scripts/data/fill.js: Write this in",
    "scripts/total.ts: Delete the first",
  ]);
});

test("packages come from the registry, and only the mobile app has Node", async () => {
  expect.hasAssertions();
  const problems = await inRepo(
    {
      "bun.lock":
        '    "a": ["a@1.0.0", "", {}, "sha512-a"],\n    "b": ["b@https://example.com/b.tgz", {}, "sha512-b"],\n    "c": ["c@github:a/c#1", {}, "a-c-1"],\n    "api": ["api@workspace:apps/api"],\n',
      "mise.toml": 'node = "26"\n',
      "apps/mobile/mise.toml": 'node = "26"\n',
    },
    layoutProblems,
  );
  expect(
    problems.filter((problem) => /mise|lock/u.test(problem)),
  ).toStrictEqual([
    expect.stringContaining("bun.lock: Install this package"),
    expect.stringContaining("mise.toml: Delete this. Everything runs on Bun"),
  ]);
});

test("a script never repeats failed tests", async () => {
  expect.hasAssertions();
  const problems = await inRepo(
    {
      "package.json":
        '{ "scripts": {\n"e2e": "E2E_TELEMETRY_DISABLED=1 e2e run --retries 2"\n} }\n',
    },
    layoutProblems,
  );
  expect(
    problems.filter((problem) => problem.includes("Delete this option")),
  ).toHaveLength(1);
});

test("a file cannot hide in .gitignore, and may have a Thai name", async () => {
  expect.hasAssertions();
  const problems = await inRepo(
    { "apps/web/public/หน้าหลัก.txt": "a" },
    async () => {
      await Bun.write(".gitignore", "apps/web\n");
      return layoutProblems();
    },
  );
  expect(problems.join("\n")).toContain(
    "apps/web/public/หน้าหลัก.txt: Take it out of .gitignore",
  );
  expect(problems.join("\n")).not.toContain("no place for");
});

test("a project cannot bring rules of its own", async () => {
  expect.hasAssertions();
  const problems = await inRepo(
    {
      "bunfig.toml": '[lint.rules]\neqeqeq = "off"\n',
      "package.json": '{ "knip": {} }\n',
      "tsconfig.json": '{ "compilerOptions": { "strict": false } }\n',
      "apps/api/tsconfig.json": '{ "compilerOptions": { "noCheck": true } }\n',
    },
    layoutProblems,
  );
  expect(
    problems.filter((problem) => problem.includes("The rules come from jigo")),
  ).toHaveLength(4);
});

test("a launcher has services with build and dev, a sign-in and fakes", async () => {
  expect.hasAssertions();
  const scripts = ".claude/skills/verify-shop/scripts";
  await expect(
    lint({
      [`${scripts}/app.ts`]:
        'import { execFileSync } from "node:child_process";\n\nimport { runApp } from "@mapringg/jigo/e2e/app";\n\nawait runApp({\n  root: "..",\n  prepare: async () => {\n    execFileSync("createdb", ["shop"]);\n    await Bun.spawn(["createdb", "shop"]).exited;\n  },\n  describe: () => ({ options: { dev: true } }),\n  ports: { web: 3000 },\n  options: { language: { type: "string" } },\n  services: { web: () => ({ build: ["build"], command: ["start"], dev: ["dev"] }) },\n});\n',
      [`${scripts}/proxy.ts`]:
        'export const signedIn = {\n  signOut: "POST /sign-out",\n  signIn: async (origin: string) => ({ token: origin }),\n};\n',
      [`${scripts}/services/line.ts`]:
        'import type { Server } from "node:http";\n\nexport type Given = Server;\nexport const options = { build: "fast" };\nconst serve = (id: string) => Response.json({ id });\nexport const answers = {\n  "GET /users/:id": () => serve("a"),\n};\n',
    }),
  ).resolves.toBe("");
});

test("a launcher may import runApp under another name", async () => {
  expect.hasAssertions();
  const found = await lint({
    ".claude/skills/verify-shop/scripts/app.ts":
      'import { runApp as launch } from "@mapringg/jigo/e2e/app";\n\nawait launch({ root: "..", ports: {}, services: {} });\n',
    ".claude/skills/verify-shop/scripts/services/line.ts":
      'import { fixtures } from "../fixtures.ts";\n\nexport const answers = {\n  "POST /servers": () => Response.json(fixtures.createServer()),\n};\n',
  });
  expect(found).not.toContain("Start the apps");
  expect(found).not.toContain("Export const answers");
});

test("every rule of jigo is one lowercase word, and is on", () => {
  expect.hasAssertions();
  const rules = Object.keys(plugin.rules);
  expect(rules.filter((rule) => !/^[a-z]+$/u.test(rule))).toStrictEqual([]);
  expect(
    Object.entries(config.rules).filter(([rule]) => rule.startsWith("jigo/")),
  ).toStrictEqual(rules.map((rule) => [`jigo/${rule}`, "error"]));
});
