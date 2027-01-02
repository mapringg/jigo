import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { connect } from "node:net";
import path from "node:path";
import { text as wholeOf } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";

import { expect, onTestFinished, test } from "vitest";

import { serveSignedIn } from "../../tools/fakes/signed-in.ts";
import { isRunning, startProcess } from "../../tools/launcher/processes.ts";
import type { Process } from "../../tools/launcher/processes.ts";
import { tree } from "../tree.ts";

const APP = JSON.stringify(
  path.join(import.meta.dirname, "../..", "tools/launcher/app.ts"),
);
const AT_THE_END = "Run down when you finish.";
const USE_A_PAGE: unknown = expect.stringMatching(
  /^To use a page, run `mise exec /u,
);
const NOT_ANOTHER_WAY =
  "Repair the cause, or report it as blocked. Start no app or server in another way.";
const RUNS_AT_ONCE = 17;
const PORTS_FOR_EACH_RUN = 600;
const PORT = 10_000 + (process.pid % RUNS_AT_ONCE) * PORTS_FOR_EACH_RUN;

function project(
  files: Readonly<Record<string, string>>,
  settings: string,
  shell: Readonly<Record<string, string>> = {},
) {
  const root = tree({
    "package.json": '{ "name": "shop" }',
    "apps/web/package.json": '{ "name": "web" }',
    ...files,
    "app.mjs": `import { runApp } from ${APP};\nconst file = (name) => import.meta.dirname + "/" + name;\nconst bun = (...args) => [process.execPath, ...args];\nawait runApp({ root: import.meta.dirname, ${settings} });\n`,
  });
  const env = {
    ...process.env,
    ...shell,
    XDG_CACHE_HOME: path.join(root, "cache"),
  };
  const app = (...args: string[]) => {
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      ["app.mjs", ...args],
      { cwd: root, env, encoding: "utf8" },
    );
    expect(stderr).toBe("");
    return { code: status, ...JSON.parse(stdout) };
  };
  onTestFinished(() => void app("down"));
  return { root, app };
}

const SHOWS = `Bun.serve({ hostname: "127.0.0.1", port: process.env.PORT, fetch: () => new Response(process.argv[2]) });`;
async function textAt(address: string, options: RequestInit = {}) {
  const response = await fetch(address, { redirect: "manual", ...options });
  return response.text();
}

async function pathAt(address: string): Promise<unknown> {
  const { path: found } = JSON.parse(await textAt(address));
  return found;
}

test("up builds first and serves the build, and --dev starts the other command without one", async () => {
  expect.hasAssertions();
  const web = `web: ({ ports }) => ({ env: { PORT: ports.web }, build: bun("-e", "await Bun.write('built', process.env.PORT)"), command: bun(file("shows.ts"), "the build"), dev: bun(file("shows.ts"), "dev") })`;
  const { root, app } = project(
    { "shows.ts": SHOWS },
    `ports: { web: ${PORT} }, services: { ${web} }`,
  );
  const run = app("up");
  expect(run.code, JSON.stringify(run)).toBe(0);
  await expect(textAt(run.origins.web)).resolves.toBe("the build");
  expect(readFileSync(path.join(root, "apps/web/built"), "utf8")).toBe(
    new URL(run.origins.web).port,
  );
  expect(Object.keys(run.origins)).toStrictEqual(["web"]);
  expect(run.notes).toStrictEqual([
    "This is a build of web. After an edit, run down, then up. While you write, up --dev follows the edits of each service with a dev command.",
    USE_A_PAGE,
    AT_THE_END,
  ]);
  expect(app("up", "--dev").error).toMatch(/other apps or options/u);
  app("down");
  rmSync(path.join(root, "apps/web/built"));
  const dev = app("up", "--dev");
  expect(dev.notes).toStrictEqual([USE_A_PAGE, AT_THE_END]);
  await expect(textAt(dev.origins.web)).resolves.toBe("dev");
  expect(existsSync(path.join(root, "apps/web/built"))).toBe(false);
});

test("up asks its own services without the proxy of the shell, and keeps what the shell leaves out", () => {
  expect.hasAssertions();
  const { app } = project(
    { "shows.ts": SHOWS },
    `ports: { web: ${PORT} },
    services: { web: ({ ports }) => ({ env: { PORT: ports.web }, command: bun(file("shows.ts"), "x"), timeout: 5000 }) },
    describe: () => ({ left: [process.env.NO_PROXY, process.env.no_proxy] }),`,
    {
      HTTP_PROXY: "http://127.0.0.1:1",
      NO_PROXY: "a.test",
      no_proxy: "b.test",
    },
  );
  const run = app("up");
  expect(run.code, JSON.stringify(run)).toBe(0);
  const left = "b.test,localhost,.localhost,127.0.0.1,[::1]";
  expect(run.left).toStrictEqual([left, left]);
});

test("a build that fails stops up and says where to read why", () => {
  expect.hasAssertions();
  const web = `web: () => ({ build: bun("-e", "console.log('no'); process.exit(3)"), command: bun(file("shows.ts")) })`;
  const { app } = project(
    { "shows.ts": SHOWS },
    `ports: { web: ${PORT} }, services: { ${web} }`,
  );
  const { code, error, leftRunning, notes } = app("up");
  expect([code, leftRunning, notes]).toStrictEqual([1, [], [NOT_ANOTHER_WAY]]);
  expect(error).toMatch(
    /^web build did not start: it stopped\. Read .+web build\.log\. A service gets only basic settings/u,
  );
});

const builtOnly = (name: string) =>
  `ports: { "${name}": ${PORT} }, services: { "${name}": ({ ports }) => ({ cwd: ".", env: { PORT: ports["${name}"] }, build: bun("-e", "await Bun.write('built.ts', await Bun.file('shows.ts').text())"), command: bun("built.ts", "built") }) }`;

test("a service without dev is built for --dev too, and a name that looks like a copy is refused", async () => {
  expect.hasAssertions();
  const run = project({ "shows.ts": SHOWS }, builtOnly("web")).app(
    "up",
    "--dev",
  );
  expect(run.code, JSON.stringify(run)).toBe(0);
  await expect(textAt(run.origins.web)).resolves.toBe("built");
  expect(run.notes).toStrictEqual([
    "This is a build of web. After an edit, run down, then up. While you write, up --dev follows the edits of each service with a dev command.",
    USE_A_PAGE,
    AT_THE_END,
  ]);
  expect(project({}, builtOnly("web-2")).app("up").error).toMatch(
    /^Give web-2 a name without a number/u,
  );
  expect(project({}, builtOnly("web build")).app("up").error).toMatch(
    /^Give web build a name without spaces/u,
  );
  const start = (settings: string) => project({}, settings).app("up").error;
  expect(start('ports: { "oauth-2": 1 }, services: {}')).toMatch(
    /^Give oauth-2 a name without a number/u,
  );
  expect(start('ports: {}, services: {}, copies: ["web"]')).toMatch(
    /^Take web out of copies/u,
  );
  expect(
    start('ports: {}, services: { line: () => ({ answers: "line.ts" }) }'),
  ).toBe("Give line a port in ports.");
});

const browserNoteWhenUnshareEndsWith = (code: number) => {
  const bin = tree({ unshare: `#!/bin/sh\nexit ${code}\n` });
  chmodSync(path.join(bin, "unshare"), 0o755);
  const { app } = project(
    { "shows.ts": SHOWS },
    `ports: { web: ${PORT} }, services: { web: ({ ports }) => ({ env: { PORT: ports.web }, command: bun(file("shows.ts"), "x") }) }`,
    { PATH: `${bin}:${process.env.PATH}` },
  );
  const { notes, origins } = app("up");
  app("down");
  return String(notes[0]).replace(origins.web, "WEB");
};

const browserNoteWith = (args: string) =>
  new RegExp(
    `^To use a page, run \`mise exec -- agent-browser --session (app-[0-9a-f]{12}) --args '${args}--no-proxy-server,--host-resolver-rules=MAP \\* ~NOTFOUND,EXCLUDE localhost,EXCLUDE \\*\\.localhost,EXCLUDE 127\\.0\\.0\\.1,EXCLUDE ::1' open WEB\`\\. Its pages load nothing from another computer, but WebRTC is not blocked\\. The next commands need only --session \\1\\.$`,
    "u",
  );

test("a run gives the whole command for a browser that stays on this computer, without the sandbox only where there is none", () => {
  expect.hasAssertions();
  expect(browserNoteWhenUnshareEndsWith(0)).toMatch(browserNoteWith(""));
  expect(browserNoteWhenUnshareEndsWith(1)).toMatch(
    browserNoteWith(process.platform === "linux" ? "--no-sandbox," : ""),
  );
});

test("a run with several addresses and no signed-in one lets the reader choose the page", () => {
  expect.hasAssertions();
  const service = `({ ports }) => ({ env: { PORT: ports.NAME }, command: bun(file("shows.ts"), "x") })`;
  const { app } = project(
    { "shows.ts": SHOWS },
    `ports: { api: ${PORT}, web: ${PORT + 1} }, services: { api: ${service.replace("NAME", "api")}, web: ${service.replace("NAME", "web")} }`,
  );
  expect(app("up").notes[0]).toContain(
    " open ADDRESS`. Take the page's ADDRESS from origins. ",
  );
});

test("the notes of a project stay, and a broken run never says what to do with a whole one", () => {
  expect.hasAssertions();
  const { root, app } = project(
    { "shows.ts": SHOWS },
    `ports: { web: ${PORT} }, services: { web: ({ ports }) => ({ cwd: ".", env: { PORT: ports.web }, command: bun("shows.ts"), ...(require("node:fs").existsSync(file("new")) && { build: bun("-e", "") }) }) },
    checks: () => [{ name: "whole", ok: !require("node:fs").existsSync(file("bad")), detail: "" }],
    describe: () => ({ notes: ["Keep the account."] }),`,
  );
  app("up");
  writeFileSync(path.join(root, "new"), "");
  expect(app("status").notes).toStrictEqual(["Keep the account.", USE_A_PAGE]);
  writeFileSync(path.join(root, "bad"), "");
  expect(app("up").notes).toStrictEqual([
    "It was already up.",
    "Keep the account.",
    NOT_ANOTHER_WAY,
  ]);
});

test("cleanup runs only for copies whose data was begun", () => {
  expect.hasAssertions();
  const { root, app } = project(
    { "shows.ts": SHOWS },
    `ports: { web: ${PORT} }, copies: ["web"],
    services: { web: ({ ports }) => ({ env: { PORT: ports.web }, command: bun(file("shows.ts"), "x") }) },
    prepare: () => { throw new Error("no database"); },
    cleanup: ({ copy }) => { require("node:fs").appendFileSync(file("cleaned"), String(copy)); return []; },`,
  );
  expect(app("up", "--copies=3").error).toBe("no database");
  expect(readFileSync(path.join(root, "cleaned"), "utf8")).toBe("1");
});

test("cleanup tries every copy, says why up failed too, and later tries only what is left", () => {
  expect.hasAssertions();
  const { root, app } = project(
    {},
    `ports: {}, copies: ["web"], services: { web: () => ({ command: ["sleep", "60"], ready: () => true }) },
    prepare: ({ copy }) => { require("node:fs").writeFileSync(file("db" + copy), ""); if (copy === 2) throw new Error("prepare failed"); },
    cleanup: ({ copy }) => {
      const fs = require("node:fs");
      if (copy === 2 && !fs.existsSync(file("free"))) throw new Error("db2 is busy");
      fs.rmSync(file("db" + copy));
      return [];
    },`,
  );
  const { error, leftRunning, notes } = app("up", "--copies=3");
  expect([error, leftRunning, notes]).toStrictEqual([
    "prepare failed",
    ["the data of copy 2 (db2 is busy)"],
    [NOT_ANOTHER_WAY, "Something is left. Run down."],
  ]);
  expect(
    [1, 2, 3].map((copy) => existsSync(path.join(root, `db${copy}`))),
  ).toStrictEqual([false, true, false]);
  const down = app("down");
  expect([down.leftRunning, down.notes]).toStrictEqual([
    ["the data of copy 2 (db2 is busy)"],
    ["Something is left. Run down."],
  ]);
  expect(app("status").notes).toStrictEqual(["Something is left. Run down."]);
  writeFileSync(path.join(root, "free"), "");
  expect(app("down").leftRunning).toStrictEqual([]);
  expect(existsSync(path.join(root, "db2"))).toBe(false);
});

const typed = (name: string, text: string) => [
  name,
  `import { runApp } from ${APP};\nimport type { SignedIn } from ${APP};\n${text}`,
];

const launcher = (web: string) =>
  `await runApp({ root: ".", ports: { store: 1, web: 2 }, copies: ["store", "web", "worker"], services: { web: ({ at }) => (${web}), worker: () => ({ command: ["work"] }) } });\nexport type { SignedIn };\n`;

test("the types know every port, and refuse a service or a session that cannot work", () => {
  expect.hasAssertions();
  const jigo = path.join(import.meta.dirname, "../..");
  const root = tree({
    "tsconfig.json": JSON.stringify({
      compilerOptions: {
        strict: true,
        noEmit: true,
        skipLibCheck: true,
        target: "esnext",
        module: "preserve",
        moduleDetection: "force",
        allowImportingTsExtensions: true,
        types: ["node"],
        typeRoots: [path.join(jigo, "node_modules/@types")],
      },
    }),
    ...Object.fromEntries([
      typed(
        "good.ts",
        launcher(`{ command: ["start"], env: { STORE: at("store") } }`),
      ),
      typed(
        "mixed.ts",
        launcher(
          `{ command: ["start"], answers: "line.ts", env: { STORE: at("store") } }`,
        ),
      ),
      typed(
        "empty.ts",
        "export const signedIn: SignedIn = { signIn: async () => ({}) };\nexport { runApp };\n",
      ),
    ]),
  });
  const { stdout } = spawnSync(
    path.join(jigo, "node_modules/.bin/tsc"),
    ["-p", "."],
    { cwd: root, encoding: "utf8" },
  );
  expect(
    [...new Set(stdout.match(/^\S+?(?=\()/gmu))].toSorted(),
    stdout,
  ).toStrictEqual(["empty.ts", "mixed.ts"]);
});

test("down cleans every copy of a run that an older jigo started", () => {
  expect.hasAssertions();
  const { root, app } = project(
    { "shows.ts": SHOWS },
    `ports: { web: ${PORT} }, copies: ["web"],
    services: { web: ({ ports }) => ({ env: { PORT: ports.web }, command: bun(file("shows.ts"), "x") }) },
    cleanup: ({ copy }) => { require("node:fs").appendFileSync(file("cleaned"), String(copy)); return []; },`,
  );
  expect(app("up", "--copies=2").ok).toBe(true);
  const runs = path.join(root, "cache/verification/runs");
  const file = readdirSync(runs).find((name) => name.endsWith(".json")) ?? "";
  const state = path.join(runs, file);
  const { prepared, ...older } = JSON.parse(readFileSync(state, "utf8"));
  expect(prepared).toStrictEqual([1, 2]);
  writeFileSync(state, JSON.stringify(older));
  const { ok, leftRunning } = app("down");
  expect([ok, leftRunning]).toStrictEqual([true, []]);
  expect(readFileSync(path.join(root, "cleaned"), "utf8")).toBe("12");
});

test("copies run side by side on their own ports and data, with one build and shared services", async () => {
  expect.hasAssertions();
  const services = `services: {
    store: ({ ports }) => ({ cwd: ".", env: { PORT: ports.store }, command: bun(file("shows.ts"), "store") }),
    web: ({ at, copy, data, ports }) => ({ env: { PORT: ports.web }, build: bun("-e", "require('fs').appendFileSync('built', 'x')"), command: bun(file("shows.ts"), [copy, data.database, at("store"), at("web")].join(" ")) }),
  },
  copies: ["web"],
  prepare: ({ copy }, keep) => { keep({ database: "shop-" + copy }); keep({ more: copy }); },
  describe: ({ data }) => ({ database: data.database }),
  checks: ({ data }) => [{ name: "database", ok: data.more > 0 && Object.keys(data).length === 2, detail: data.database }],
  cleanup: ({ data }) => { require("node:fs").appendFileSync(file("cleaned"), data.database + "\\n"); return []; },`;
  const { root, app } = project(
    { "shows.ts": SHOWS },
    `ports: { store: ${PORT}, web: ${PORT + 100} }, ${services}`,
  );
  expect(app("up", "--copies=0").error).toMatch(/^Say how many copies/u);
  expect(app("up", "--copies").error).toMatch(
    /^Usage: .+\[--dev\] \[--copies=<value>\]/u,
  );
  const run = app("up", "--copies=3");
  expect(run.code, JSON.stringify(run)).toBe(0);
  type Copy = { database: string; origins: { web: string; store: string } };
  const { copies }: { copies: Copy[] } = run;
  expect(copies).toHaveLength(3);
  expect(copies.map(({ database }) => database)).toStrictEqual([
    "shop-1",
    "shop-2",
    "shop-3",
  ]);
  expect(copies.at(0)?.origins).toStrictEqual(run.origins);
  expect(new Set(copies.map(({ origins }) => origins.web)).size).toBe(3);
  expect(new Set(copies.map(({ origins }) => origins.store)).size).toBe(1);
  for (const [index, { origins, database }] of copies.entries()) {
    await expect(textAt(origins.web)).resolves.toBe(
      `${index + 1} ${database} ${origins.store} ${origins.web}`,
    );
  }
  expect(readFileSync(path.join(root, "apps/web/built"), "utf8")).toBe("x");
  expect(JSON.stringify(run.checks)).toContain("copy 3: database");
  expect(app("doctor").ok).toBe(true);
  expect(app("down").leftRunning).toStrictEqual([]);
  expect(
    readFileSync(path.join(root, "cleaned"), "utf8").trim().split("\n"),
  ).toStrictEqual(["shop-1", "shop-2", "shop-3"]);
  await expect(textAt(copies.at(2)?.origins.web ?? "")).rejects.toThrow(
    /connect/iu,
  );
});

const FAKE = `const seen = [];
export const answers = {
  "GET /users/:id": (request, { id }) => Response.json({ id, seen }),
  "POST /users": async (request) => { seen.push(await request.text()); return Response.json({}, { status: 201 }); },
  "POST /jobs:batch-send": () => new Response("sent"),
  "POST /messages:send": () => new Response("sent"),
  "POST /bot:token/send": (request, { token }) => new Response(token),
  "GET /plain": () => ({ plain: true }),
  "GET /broken": () => { throw new Error("out of order"); },
};`;

test("a fake needs only its answers", async () => {
  expect.hasAssertions();
  const { app } = project(
    { "line.ts": FAKE },
    `ports: { line: ${PORT} }, services: { line: () => ({ answers: file("line.ts") }) }`,
  );
  const { origins, ...run } = app("up");
  expect(run.code, JSON.stringify(run)).toBe(0);
  const ask = async (route: string, options: RequestInit = {}) => {
    const response = await fetch(origins.line + route, options);
    return [response.status, await response.text()];
  };
  await expect(
    ask("/users", { method: "POST", body: "Mali" }),
  ).resolves.toStrictEqual([201, "{}"]);
  await expect(ask("/users/7")).resolves.toStrictEqual([
    200,
    '{"id":"7","seen":["Mali"]}',
  ]);
  await expect(ask("/users/caf%C3%A9%2F1")).resolves.toStrictEqual([
    200,
    '{"id":"café/1","seen":["Mali"]}',
  ]);
  await expect(ask("/users/7", { method: "DELETE" })).resolves.toStrictEqual([
    501,
    '{"error":"This fake has no answer for DELETE /users/7."}',
  ]);
  await expect(ask("/broken")).resolves.toStrictEqual([
    500,
    '{"error":"out of order"}',
  ]);
  const method = "POST";
  await expect(ask("/messages:send", { method })).resolves.toStrictEqual([
    200,
    "sent",
  ]);
  await expect(ask("/bot12:AB/send", { method })).resolves.toStrictEqual([
    200,
    "12:AB",
  ]);
  for (const route of ["/messages:recall", "/messages123", "/jobsXX-send"]) {
    await expect(ask(route, { method })).resolves.toContain(501);
  }
  await expect(ask("/plain")).resolves.toStrictEqual([
    500,
    '{"error":"The answer to GET /plain is not a Response."}',
  ]);
});

test("a fake that is written another way says how to write it", () => {
  expect.hasAssertions();
  for (const key of ["/users", "GET /users?id=:id"]) {
    const { app } = project(
      {
        "line.ts": `export const answers = { "${key}": () => new Response() };`,
      },
      `ports: { line: ${PORT} }, services: { line: () => ({ answers: file("line.ts") }) }`,
    );
    const { code, error } = app("up");
    expect(code).toBe(1);
    const { log: file = "" } =
      /Read (?<log>.+\.log)\./u.exec(error)?.groups ?? {};
    const log = readFileSync(file, "utf8");
    expect(log).toMatch(/Write each answer as "POST \/path\/:id"/u);
    expect(log).toContain(`This one is not: ${key}.`);
  }
});

async function sendRaw(address: string, line: string) {
  const { host, hostname, port } = new URL(address);
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const socket = connect(Number(port), hostname, () =>
    socket.write(`${line}\r\nHost: ${host}\r\nConnection: close\r\n\r\n`),
  );
  socket.once("data", (data) => resolve(String(data)));
  socket.on("error", reject);
  const answer = await promise;
  socket.destroy();
  return answer;
}

async function talk(front: string) {
  const { promise, resolve, reject } = Promise.withResolvers<unknown>();
  const socket = new WebSocket(`${front.replace("http", "ws")}/live`);
  socket.addEventListener("error", reject);
  socket.addEventListener("open", () => socket.send("hello"));
  socket.addEventListener("message", ({ data }) => resolve(data));
  const answer = await promise;
  socket.close();
  return answer;
}

const SITE = `let good = 1;
let signIns = 0;
let left = 0;
let orders = 0;
let pause = 0;
let consents = 0;
const own = process.env.PORT;
Bun.serve({ hostname: process.env.HOSTNAME ?? "127.0.0.1", port: own,
  websocket: { message: (socket, text) => { socket.send(socket.data + text); } },
  async fetch(request, server) {
    const { pathname, origin } = new URL(request.url);
    const cookies = new Bun.CookieMap(request.headers.get("cookie") ?? "");
    if (pathname === "/sign-in") { await Bun.sleep(pause); signIns += 1; return new Response(null, { status: 204, headers: { "set-cookie": "session=" + good + "; Path=/" } }); }
    if (pathname === "/end") { good += 1; return new Response("ended"); }
    if (pathname === "/count") return new Response(String(signIns));
    if (pathname === "/orders") orders += 1;
    if (pathname === "/login/consent") { consents += 1; return new Response(null, { status: 303, headers: { location: "?confirmed=1" } }); }
    if (pathname === "/invite") { consents += 1; return Response.redirect(origin + "/login?invited=1", 303); }
    if (pathname === "/connect") { consents += 1; return Response.redirect("https://example.com/login/oauth", 302); }
    if (pathname === "/connect-here") { return Response.redirect("http://localhost:9/login/oauth", 302); }
    if (pathname === "/events") { return new Response(new ReadableStream({ async start(sink) { await Bun.sleep(3000); sink.close(); } })); }
    if (pathname === "/consents") return new Response(String(consents));
    if (pathname === "/orders/count") return new Response(String(orders));
    if (pathname === "/pause") { pause = 600; return new Response("ok"); }
    if (cookies.get("session") !== String(good)) return pathname === "/public" ? Response.redirect(process.env.APP_URL + "/login", 303) : pathname === "/relative" ? new Response(null, { status: 302, headers: { location: "login?next=home" } }) : pathname === "/page" ? Response.redirect(origin + "/signin?next=/page") : new Response(null, { status: 401 });
    if (pathname === "/live") return server.upgrade(request, { data: "live " }) ? undefined : new Response(null, { status: 400 });
    if (pathname === "/rotate") { good += 1; return new Response("rotated", { headers: [["set-cookie", "session=" + good], ["set-cookie", "theme=dark"]] }); }
    if (pathname === "/slow") { request.signal.addEventListener("abort", () => { left += 1; }); await Bun.sleep(3000); return new Response("late"); }
    if (pathname === "/left") return new Response(String(left));
    if (pathname === "/half") return new Response(new ReadableStream({ async start(sink) { sink.enqueue("half"); await Bun.sleep(100); process.exit(); } }));
    if (pathname === "/bare") return new Response(null, { status: 302, headers: { location: origin.slice(5) + "/page#end" } });
    if (pathname === "/away") return Response.redirect(origin + "/page?x=1", 302);
    if (pathname === "/abroad") return Response.redirect("https://example.com/page", 302);
    return Response.json({ path: request.url.slice(origin.length), body: await request.text(), theme: cookies.get("theme"), origin: request.headers.get("origin"), referer: request.headers.get("referer"), host: request.headers.get("host") });
  } });`;
const SIGNED_IN = `export const signedIn = { signOut: "POST /signout", signIn: async (origin) => {
  const response = await fetch(origin + "/sign-in", { method: "POST" });
  return { cookies: { session: response.headers.getSetCookie()[0].split(/[=;]/)[1] } };
} };`;

test("a sign-out address with a letter that no request can hold is refused at the start", async () => {
  expect.hasAssertions();
  const root = tree({
    "signed-in.ts": SIGNED_IN.replace("/signout", "/déconnexion"),
  });
  await expect(serveSignedIn(path.join(root, "signed-in.ts"))).rejects.toThrow(
    /must export const signedIn/u,
  );
});

test("a sign-out with DELETE leaves the other methods of its address open", async () => {
  expect.hasAssertions();
  const { app } = project(
    {
      "site.ts": SITE,
      "signed-in.ts": SIGNED_IN.replace("POST /signout", "DELETE /api/session"),
    },
    `ports: { web: ${PORT}, signedIn: ${PORT + 100} }, services: {
    web: ({ at, ports }) => ({ env: { PORT: ports.web, APP_URL: at("signedIn") }, command: bun(file("site.ts")), health: "/count" }),
    signedIn: ({ at }) => ({ signedIn: file("signed-in.ts"), target: at("web") }),
  }`,
  );
  const { signedIn: front } = app("up").origins;
  const statusOf = async (method: string, route: string) => {
    const { status } = await fetch(front + route, { method });
    return status;
  };
  expect([
    await statusOf("GET", "/api/session"),
    await statusOf("POST", "/api/session"),
    await statusOf("DELETE", "/api/session"),
    await statusOf("DELETE", "/api/sess%69on/"),
  ]).toStrictEqual([200, 200, 403, 403]);
});

test("the signed-in address signs in, stays signed in, and stops the sign-out", async () => {
  expect.hasAssertions();
  const { app } = project(
    { "site.ts": SITE, "signed-in.ts": SIGNED_IN },
    `ports: { web: ${PORT}, signedIn: ${PORT + 100} }, services: {
    web: ({ at, ports }) => ({ env: { PORT: ports.web, APP_URL: at("signedIn") }, command: bun(file("site.ts")), health: "/count" }),
    signedIn: ({ at }) => ({ signedIn: file("signed-in.ts"), target: at("web") }),
  }`,
  );
  const { origins, ...run } = app("up");
  expect(run.code, JSON.stringify(run)).toBe(0);
  const { signedIn: front, web } = origins;
  expect(run.notes).toStrictEqual([
    `signedIn stays signed in. For a session that you may end, open ${front}/__proxy/sign-in.`,
    expect.stringContaining(` open ${front}\`. `),
    AT_THE_END,
  ]);
  const { host } = new URL(web);
  const headers = {
    cookie: "session=old; theme=dark",
    origin: front,
    referer: `${front}/list`,
  };
  const save = async (): Promise<unknown> =>
    JSON.parse(
      await textAt(`${front}/save?x=1`, {
        method: "POST",
        body: "milk",
        headers,
      }),
    );
  const saved = {
    path: "/save?x=1",
    body: "milk",
    theme: "dark",
    origin: web,
    referer: `${web}/list`,
    host,
  };
  await expect(save()).resolves.toStrictEqual(saved);
  await expect(textAt(`${web}/count`)).resolves.toBe("1");

  await fetch(`${web}/end`);
  await expect(Promise.all([save(), save(), save()])).resolves.toStrictEqual([
    saved,
    saved,
    saved,
  ]);
  await expect(textAt(`${web}/count`)).resolves.toBe("2");
  await fetch(`${web}/end`);
  await expect(pathAt(`${front}/page`)).resolves.toBe("/page");
  await fetch(`${web}/end`);
  await expect(pathAt(`${front}/relative`)).resolves.toBe("/relative");
  await fetch(`${web}/end`);
  await expect(pathAt(`${front}/public`)).resolves.toBe("/public");

  const rotated = await fetch(`${front}/rotate`);
  expect(rotated.headers.getSetCookie()).toStrictEqual(["theme=dark"]);
  await expect(save()).resolves.toStrictEqual(saved);
  await expect(textAt(`${web}/count`)).resolves.toBe("5");

  const at = async (route: string) => {
    const response = await fetch(front + route, { redirect: "manual" });
    return response.headers.get("location");
  };
  expect([
    await at("/away"),
    await at("/abroad"),
    await at("/bare"),
  ]).toStrictEqual([
    `${front}/page?x=1`,
    "https://example.com/page",
    `${front}/page#end`,
  ]);

  for (const [method, route] of [
    ["POST", "/signout"],
    ["POST", "/signout/"],
    ["POST", "/signout?all=1"],
    ["POST", "//signout"],
    ["POST", "/SignOut"],
    ["POST", "/sign%6Fut"],
    ["POST", "/%73ignout%2F"],
    ["POST", "/%2Fsignout"],
    ["POST", "/page/%2e%2e/signout"],
    ["POST", "/signout%20"],
    ["GET", "/signout"],
    ["DELETE", "/sign%6fut/"],
  ] as const) {
    const refused = await fetch(front + route, { method });
    expect(refused.status, `${method} ${route}`).toBe(403);
    await expect(refused.text()).resolves.toMatch(/stopped the sign-out/u);
  }
  const quiet = await fetch(`${front}/signout`, { method: "HEAD" });
  expect(quiet.status).toBe(403);
  for (const protocol of ["websocket", "h2c"]) {
    const socket = connect(Number(new URL(front).port), "127.0.0.1");
    socket.write(
      `POST /sign%6Fut HTTP/1.1\r\nhost: shop\r\nconnection: Upgrade\r\nupgrade: ${protocol}\r\n\r\n`,
    );
    await expect(wholeOf(socket)).resolves.toMatch(
      /^HTTP\/1\.1 403 [^]*stopped the sign-out/u,
    );
  }

  const own = await fetch(`${front}/__proxy/sign-in`, { redirect: "manual" });
  expect(own.headers.get("location")).toBe(web);
  expect(own.headers.get("set-cookie")).toMatch(
    /^session=\d+; Path=\/; HttpOnly; SameSite=Lax$/u,
  );
  await expect(textAt(`${web}/count`)).resolves.toBe("6");
  await expect(save()).resolves.toStrictEqual(saved);
  await expect(textAt(`${web}/count`)).resolves.toBe("6");

  await fetch(`${front}/login/consent`, { method: "POST", redirect: "manual" });
  const before = Number(await textAt(`${web}/count`));
  for (const method of ["GET", "POST"]) {
    const renewed = await fetch(`${front}/__proxy/new-session`, { method });
    expect(renewed.status).toBe(200);
  }
  await expect(textAt(`${web}/count`)).resolves.toBe(String(before + 2));

  await fetch(`${front}/connect`, { redirect: "manual" });
  await fetch(`${front}/connect-here`, { redirect: "manual" });
  await expect(textAt(`${web}/count`)).resolves.toBe(String(before + 2));
  await fetch(`${front}/invite`, { method: "POST", redirect: "manual" });
  await expect(textAt(`${web}/consents`)).resolves.toBe("3");

  const signal = AbortSignal.timeout(2000);
  const events = await fetch(`${front}/events`, { signal });
  expect(events.status).toBe(200);
  await events.body?.cancel();

  await expect(talk(front)).resolves.toBe("live hello");
  await fetch(`${web}/end`);
  await expect(talk(front)).resolves.toBe("live hello");

  await expect(sendRaw(front, "GET http://[ HTTP/1.1")).resolves.toMatch(
    /^HTTP\/1\.1 400 /u,
  );
  await expect(sendRaw(front, "GET // HTTP/1.1")).resolves.toMatch(
    /^HTTP\/1\.1 200 /u,
  );

  await expect(
    fetch(`${front}/slow`, { signal: AbortSignal.timeout(300) }),
  ).rejects.toThrow(/timed out/u);
  await sleep(300);
  await expect(textAt(`${front}/left`)).resolves.toBe("1");

  await fetch(`${web}/pause`);
  await fetch(`${web}/end`);
  await expect(
    fetch(`${front}/orders`, {
      method: "POST",
      body: "milk",
      signal: AbortSignal.timeout(300),
    }),
  ).rejects.toThrow(/timed out/u);
  await sleep(700);
  await expect(textAt(`${web}/orders/count`)).resolves.toBe("1");

  await expect(
    textAt(`${front}/half`, { signal: AbortSignal.timeout(5000) }),
  ).rejects.not.toMatchObject({ name: "TimeoutError" });
});

test("the signed-in address reaches an app that listens on IPv6 only", async () => {
  expect.hasAssertions();
  const { app } = project(
    { "site.ts": SITE, "signed-in.ts": SIGNED_IN },
    `ports: { web: ${PORT}, signedIn: ${PORT + 100} }, services: {
    web: ({ ports }) => ({ env: { PORT: ports.web, HOSTNAME: "::1" }, command: bun(file("site.ts")), health: "/count" }),
    signedIn: ({ at }) => ({ signedIn: file("signed-in.ts"), target: at("web") }),
  }`,
  );
  const { origins, ...run } = app("up");
  expect(run.code, JSON.stringify(run)).toBe(0);
  await expect(pathAt(`${origins.signedIn}/list`)).resolves.toBe("/list");
});

test("up fails when nobody can sign in", () => {
  expect.hasAssertions();
  const { app } = project(
    {
      "site.ts": SITE,
      "signed-in.ts": `export const signedIn = { signIn: async () => ({ cookies: { session: "" } }) };`,
    },
    `ports: { web: ${PORT}, signedIn: ${PORT + 100} }, services: {
    web: ({ ports }) => ({ env: { PORT: ports.web }, command: bun(file("site.ts")), health: "/count" }),
    signedIn: ({ at }) => ({ signedIn: file("signed-in.ts"), target: at("web"), timeout: 2000 }),
  }`,
  );
  const { code, error } = app("up");
  expect(code).toBe(1);
  expect(error).toMatch(
    /signedIn did not start: HTTP 503 from \/__proxy\/health/u,
  );
});

test("a build that has just ended well counts as passed, before its exit code has arrived", async () => {
  expect.hasAssertions();
  const root = tree({ "package.json": "{}" });
  const held: Process[] = [];
  const { hasPassed } = await startProcess({
    command: ["sleep", "0.2"],
    cwd: root,
    log: path.join(root, "log"),
    keep: (started) => void held.push(started),
  });
  while (isRunning(held[0])) {
    Bun.sleepSync(5);
  }
  await expect(hasPassed()).resolves.toBe(true);
});

test("a service reads no .env file, neither by Bun nor by its own code, also when it preloads a guard", async () => {
  expect.hasAssertions();
  const settings = JSON.stringify(
    path.join(import.meta.dirname, "../../src/shared/settings-file.ts"),
  );
  const { app } = project(
    {
      "apps/web/.env": "SECRET_KEY=made-up\n",
      "guard.ts": 'process.env.GUARD = "on";',
      "apps/web/env.ts": `import { loadSettingsFile } from ${settings};\nloadSettingsFile();\nBun.serve({ hostname: "127.0.0.1", port: process.env.PORT, fetch: () => new Response((process.env.SECRET_KEY ?? "none") + " " + process.env.GUARD) });`,
    },
    `ports: { web: ${PORT} }, services: { web: ({ ports }) => ({ env: { PORT: ports.web, BUN_OPTIONS: "--preload=" + file("guard.ts") }, command: bun("env.ts") }) }`,
  );
  const { origins } = app("up");
  await expect(textAt(origins.web)).resolves.toBe("none on");
});
