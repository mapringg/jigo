import { deepEqual, equal, match, rejects } from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";

import { isRunning, startProcess } from "../testing/app-processes.ts";
import { tree } from "./tree.mjs";

const APP = JSON.stringify(join(import.meta.dirname, "..", "testing", "app.ts"));
const PORT = 33_000 + (process.pid % 17) * 600;

function project(t, files, settings) {
  const ended = {};
  t.after(() => ended.down?.());
  const root = tree(t, {
    "package.json": '{ "name": "shop" }',
    "apps/web/package.json": '{ "name": "web" }',
    ...files,
    "app.mjs": `import { runApp } from ${APP};\nconst file = (name) => import.meta.dirname + "/" + name;\nconst bun = (...args) => [process.execPath, ...args];\nawait runApp({ root: import.meta.dirname, ${settings} });\n`,
  });
  const env = { ...process.env, XDG_CACHE_HOME: join(root, "cache") };
  const app = (...args) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, ["app.mjs", ...args], { cwd: root, env, encoding: "utf8" });
    equal(stderr, "");
    return { code: status, ...JSON.parse(stdout) };
  };
  ended.down = () => app("down");
  return { root, app };
}

const SHOWS = `Bun.serve({ hostname: "127.0.0.1", port: process.env.PORT, fetch: () => new Response(process.argv[2]) });`;
const textAt = async (address, options) => (await fetch(address, { redirect: "manual", ...options })).text();

test("up builds first and serves the build, and --dev starts the other command without one", async (t) => {
  const web = `web: ({ ports }) => ({ env: { PORT: ports.web }, build: bun("-e", "await Bun.write('built', process.env.PORT)"), command: bun(file("shows.ts"), "the build"), dev: bun(file("shows.ts"), "dev") })`;
  const { root, app } = project(t, { "shows.ts": SHOWS }, `ports: { web: ${PORT} }, services: { ${web} }`);
  const run = app("up");
  equal(run.code, 0, JSON.stringify(run));
  equal(await textAt(run.origins.web), "the build");
  equal(readFileSync(join(root, "apps/web/built"), "utf8"), new URL(run.origins.web).port);
  deepEqual(Object.keys(run.origins), ["web"]);
  match(app("up", "--dev").error, /other apps or options/u);
  app("down");
  spawnSync("rm", [join(root, "apps/web/built")]);
  equal(await textAt(app("up", "--dev").origins.web), "dev");
  equal(existsSync(join(root, "apps/web/built")), false);
});

test("a build that fails stops up and says where to read why", (t) => {
  const web = `web: () => ({ build: bun("-e", "console.log('no'); process.exit(3)"), command: bun(file("shows.ts")) })`;
  const { app } = project(t, { "shows.ts": SHOWS }, `ports: { web: ${PORT} }, services: { ${web} }`);
  const { code, error, leftRunning } = app("up");
  deepEqual([code, leftRunning], [1, []]);
  match(error, /^web build did not start: it stopped\. Read .+web build\.log\.$/u);
});

test("a service without dev is built for --dev too, and a name that looks like a copy is refused", async (t) => {
  const web = (name) => `ports: { "${name}": ${PORT} }, services: { "${name}": ({ ports }) => ({ cwd: ".", env: { PORT: ports["${name}"] }, build: bun("-e", "await Bun.write('built.ts', process.env.CODE)"), inherit: ["CODE"], command: bun("built.ts", "built") }) }`;
  const before = process.env.CODE;
  process.env.CODE = SHOWS;
  t.after(() => before === undefined ? delete process.env.CODE : (process.env.CODE = before));
  const run = project(t, {}, web("web")).app("up", "--dev");
  equal(run.code, 0, JSON.stringify(run));
  equal(await textAt(run.origins.web), "built");
  match(project(t, {}, web("web-2")).app("up").error, /^Give the service web-2 a name without a number/u);
  match(project(t, {}, web("web build")).app("up").error, /^Give the service web build a name without spaces/u);
});

test("cleanup runs only for copies whose data was begun", (t) => {
  const { root, app } = project(t, { "shows.ts": SHOWS }, `ports: { web: ${PORT} }, copies: ["web"],
    services: { web: ({ ports }) => ({ env: { PORT: ports.web }, command: bun(file("shows.ts"), "x") }) },
    prepare: () => { throw new Error("no database"); },
    cleanup: ({ copy }) => { require("node:fs").appendFileSync(file("cleaned"), String(copy)); return []; },`);
  equal(app("up", "--copies=3").error, "no database");
  equal(readFileSync(join(root, "cleaned"), "utf8"), "1");
});

test("cleanup tries every copy, says why up failed too, and later tries only what is left", (t) => {
  const { root, app } = project(t, {}, `ports: {}, copies: ["web"], services: { web: () => ({ command: ["sleep", "60"], ready: () => true }) },
    prepare: ({ copy }) => { require("node:fs").writeFileSync(file("db" + copy), ""); if (copy === 2) throw new Error("prepare failed"); },
    cleanup: ({ copy }) => {
      const fs = require("node:fs");
      if (copy === 2 && !fs.existsSync(file("free"))) throw new Error("db2 is busy");
      fs.rmSync(file("db" + copy));
      return [];
    },`);
  const { error, leftRunning } = app("up", "--copies=3");
  deepEqual([error, leftRunning], ["prepare failed", ["the data of copy 2 (db2 is busy)"]]);
  deepEqual([1, 2, 3].map((copy) => existsSync(join(root, `db${copy}`))), [false, true, false]);
  deepEqual(app("down").leftRunning, ["the data of copy 2 (db2 is busy)"]);
  writeFileSync(join(root, "free"), "");
  deepEqual(app("down").leftRunning, []);
  equal(existsSync(join(root, "db2")), false);
});

test("the types know every port, and refuse a service or a session that cannot work", (t) => {
  const code = (name, text) => [name, `import { runApp } from ${APP};\nimport type { SignedIn } from ${APP};\n${text}`];
  const launcher = (web) => `await runApp({ root: ".", ports: { store: 1, web: 2 }, copies: ["web"], services: { web: ({ at }) => (${web}) } });\nexport type { SignedIn };\n`;
  const jigo = join(import.meta.dirname, "..");
  const root = tree(t, {
    "tsconfig.json": JSON.stringify({ compilerOptions: { strict: true, noEmit: true, skipLibCheck: true, target: "esnext", module: "preserve", moduleDetection: "force", allowImportingTsExtensions: true, types: ["node"], typeRoots: [join(jigo, "node_modules/@types")] } }),
    ...Object.fromEntries([
      code("good.ts", launcher(`{ command: ["start"], env: { STORE: at("store") } }`)),
      code("mixed.ts", launcher(`{ command: ["start"], answers: "line.ts", env: { STORE: at("store") } }`)),
      code("empty.ts", "export const signedIn: SignedIn = { signIn: async () => ({}) };\nexport { runApp };\n"),
    ]),
  });
  const { stdout } = spawnSync(join(jigo, "node_modules/.bin/tsc"), ["-p", "."], { cwd: root, encoding: "utf8" });
  deepEqual([...new Set(stdout.match(/^[^\s/(]+(?=\()/gmu))].sort(), ["empty.ts", "mixed.ts"], stdout);
});

test("down cleans every copy of a run that an older jigo started", (t) => {
  const { root, app } = project(t, { "shows.ts": SHOWS }, `ports: { web: ${PORT} }, copies: ["web"],
    services: { web: ({ ports }) => ({ env: { PORT: ports.web }, command: bun(file("shows.ts"), "x") }) },
    cleanup: ({ copy }) => { require("node:fs").appendFileSync(file("cleaned"), String(copy)); return []; },`);
  equal(app("up", "--copies=2").ok, true);
  const runs = join(root, "cache/verification/runs");
  const state = join(runs, readdirSync(runs).find((name) => name.endsWith(".json")));
  const { prepared, ...older } = JSON.parse(readFileSync(state, "utf8"));
  deepEqual(prepared, [1, 2]);
  writeFileSync(state, JSON.stringify(older));
  const { ok, leftRunning } = app("down");
  deepEqual([ok, leftRunning], [true, []]);
  equal(readFileSync(join(root, "cleaned"), "utf8"), "12");
});

test("copies run side by side on their own ports and data, with one build and shared services", async (t) => {
  const services = `services: {
    store: ({ ports }) => ({ cwd: ".", env: { PORT: ports.store }, command: bun(file("shows.ts"), "store") }),
    web: ({ at, copy, data, ports }) => ({ env: { PORT: ports.web }, build: bun("-e", "require('fs').appendFileSync('built', 'x')"), command: bun(file("shows.ts"), [copy, data.database, at("store"), at("web")].join(" ")) }),
  },
  copies: ["web"],
  prepare: ({ copy }, keep) => { keep({ database: "shop-" + copy }); keep({ more: copy }); },
  describe: ({ data }) => ({ database: data.database }),
  checks: ({ data }) => [{ name: "database", ok: data.more > 0 && Object.keys(data).length === 2, detail: data.database }],
  cleanup: ({ data }) => { require("node:fs").appendFileSync(file("cleaned"), data.database + "\\n"); return []; },`;
  const { root, app } = project(t, { "shows.ts": SHOWS }, `ports: { store: ${PORT}, web: ${PORT + 100} }, ${services}`);
  match(app("up", "--copies=0").error, /^Say how many copies/u);
  match(app("up", "--copies").error, /^Usage: .+\[--dev\] \[--copies=<value>\]/u);
  const run = app("up", "--copies=3");
  equal(run.code, 0, JSON.stringify(run));
  equal(run.copies.length, 3);
  deepEqual(run.copies.map(({ database }) => database), ["shop-1", "shop-2", "shop-3"]);
  deepEqual(run.copies[0].origins, run.origins);
  equal(new Set(run.copies.map(({ origins }) => origins.web)).size, 3);
  equal(new Set(run.copies.map(({ origins }) => origins.store)).size, 1);
  for (const [index, { origins, database }] of run.copies.entries()) {
    equal(await textAt(origins.web), `${index + 1} ${database} ${origins.store} ${origins.web}`);
  }
  equal(readFileSync(join(root, "apps/web/built"), "utf8"), "x");
  equal(run.checks.some(({ name }) => name === "copy 3: database"), true);
  equal(app("doctor").ok, true);
  deepEqual(app("down").leftRunning, []);
  deepEqual(readFileSync(join(root, "cleaned"), "utf8").trim().split("\n"), ["shop-1", "shop-2", "shop-3"]);
  await fetch(run.copies[2].origins.web).then(() => { throw new Error("still up"); }, () => {});
});

const FAKE = `const seen = [];
export const answers = {
  "GET /users/:id": (request, { id }) => Response.json({ id, seen }),
  "POST /users": async (request) => { seen.push(await request.text()); return Response.json({}, { status: 201 }); },
  "POST /messages:send": () => new Response("sent"),
  "GET /plain": () => ({ plain: true }),
  "GET /broken": () => { throw new Error("out of order"); },
};`;

test("a fake needs only its answers", async (t) => {
  const { app } = project(t, { "line.ts": FAKE }, `ports: { line: ${PORT} }, services: { line: () => ({ answers: file("line.ts") }) }`);
  const { origins, ...run } = app("up");
  equal(run.code, 0, JSON.stringify(run));
  equal((await fetch(`${origins.line}/users`, { method: "POST", body: "Mali" })).status, 201);
  deepEqual(await (await fetch(`${origins.line}/users/7`)).json(), { id: "7", seen: ["Mali"] });
  const missing = await fetch(`${origins.line}/users/7`, { method: "DELETE" });
  deepEqual([missing.status, await missing.json()], [501, { error: "This fake has no answer for DELETE /users/7." }]);
  equal((await fetch(`${origins.line}/broken`)).status, 500);
  equal((await (await fetch(`${origins.line}/users/caf%C3%A9%2F1`)).json()).id, "café/1");
  const post = async (path) => (await fetch(origins.line + path, { method: "POST" })).status;
  deepEqual(await Promise.all(["/messages:send", "/messages:recall", "/messages123"].map(post)), [200, 501, 501]);
  const plain = await fetch(`${origins.line}/plain`);
  deepEqual([plain.status, await plain.json()], [500, { error: "The answer to GET /plain is not a Response." }]);
});

test("a fake that is written another way says how to write it", (t) => {
  for (const key of ["/users", "GET /users?id=:id"]) {
    const { app } = project(t, { "line.ts": `export const answers = { "${key}": () => new Response() };` }, `ports: { line: ${PORT} }, services: { line: () => ({ answers: file("line.ts") }) }`);
    const { code, error } = app("up");
    equal(code, 1);
    const log = readFileSync(/Read (?<log>.+)\.$/u.exec(error).groups.log, "utf8");
    match(log, /Write each answer as "POST \/path\/:id"/u);
    equal(log.includes(`This one is not: ${key}.`), true);
  }
});

const sendRaw = (address, line) =>
  new Promise((resolve, reject) => {
    const { host, hostname, port } = new URL(address);
    const socket = connect(Number(port), hostname, () => socket.write(`${line}\r\nHost: ${host}\r\nConnection: close\r\n\r\n`));
    socket.once("data", (data) => { resolve(String(data)); socket.destroy(); });
    socket.on("error", reject);
  });

const SITE = `let good = 1;
let signIns = 0;
let left = 0;
let orders = 0;
let pause = 0;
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
    if (pathname === "/orders/count") return new Response(String(orders));
    if (pathname === "/pause") { pause = 600; return new Response("ok"); }
    if (cookies.get("session") !== String(good)) return pathname === "/relative" ? new Response(null, { status: 302, headers: { location: "login?next=home" } }) : pathname === "/page" ? Response.redirect(origin + "/signin?next=/page") : new Response(null, { status: 401 });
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

test("the signed-in address signs in, stays signed in, and stops the sign-out", async (t) => {
  const { app } = project(t, { "site.ts": SITE, "signed-in.ts": SIGNED_IN }, `ports: { web: ${PORT}, signedIn: ${PORT + 100} }, services: {
    web: ({ ports }) => ({ env: { PORT: ports.web }, command: bun(file("site.ts")), health: "/count" }),
    signedIn: ({ at }) => ({ signedIn: file("signed-in.ts"), target: at("web") }),
  }`);
  const { origins, ...run } = app("up");
  equal(run.code, 0, JSON.stringify(run));
  const { signedIn: front, web } = origins;
  const { host } = new URL(web);
  const headers = { cookie: "session=old; theme=dark", origin: front, referer: `${front}/list` };
  const save = async () => (await fetch(`${front}/save?x=1`, { method: "POST", body: "milk", headers })).json();
  const saved = { path: "/save?x=1", body: "milk", theme: "dark", origin: web, referer: `${web}/list`, host };
  deepEqual(await save(), saved);
  equal(await textAt(`${web}/count`), "1");

  await fetch(`${web}/end`);
  deepEqual(await Promise.all([save(), save(), save()]), [saved, saved, saved]);
  equal(await textAt(`${web}/count`), "2");
  await fetch(`${web}/end`);
  equal(JSON.parse(await textAt(`${front}/page`)).path, "/page");
  await fetch(`${web}/end`);
  equal(JSON.parse(await textAt(`${front}/relative`)).path, "/relative");

  const rotated = await fetch(`${front}/rotate`);
  deepEqual(rotated.headers.getSetCookie(), ["theme=dark"]);
  deepEqual(await save(), saved);
  equal(await textAt(`${web}/count`), "4");

  const at = async (path) => (await fetch(front + path, { redirect: "manual" })).headers.get("location");
  deepEqual([await at("/away"), await at("/abroad"), await at("/bare")], [`${front}/page?x=1`, "https://example.com/page", `${front}/page#end`]);

  for (const path of ["/signout", "/signout/", "/signout?all=1", "//signout", "/SignOut"]) {
    const refused = await fetch(front + path, { method: "POST" });
    equal(refused.status, 403);
    match(await refused.text(), /stopped the sign-out/u);
  }

  const own = await fetch(`${front}/__proxy/sign-in`, { redirect: "manual" });
  equal(own.headers.get("location"), web);
  match(own.headers.get("set-cookie"), /^session=\d+; Path=\/; HttpOnly; SameSite=Lax$/u);
  equal(await textAt(`${web}/count`), "5");
  deepEqual(await save(), saved);
  equal(await textAt(`${web}/count`), "5");

  const talk = async () => {
    const socket = new WebSocket(`${front.replace("http", "ws")}/live`);
    const answer = await new Promise((resolve, reject) => {
      socket.onerror = reject;
      socket.onopen = () => socket.send("hello");
      socket.onmessage = ({ data }) => resolve(data);
    });
    socket.close();
    return answer;
  };
  equal(await talk(), "live hello");
  await fetch(`${web}/end`);
  equal(await talk(), "live hello");

  match(await sendRaw(front, "GET http://[ HTTP/1.1"), /^HTTP\/1\.1 400 /u);
  match(await sendRaw(front, "GET // HTTP/1.1"), /^HTTP\/1\.1 200 /u);

  await rejects(fetch(`${front}/slow`, { signal: AbortSignal.timeout(300) }));
  await sleep(300);
  equal(await textAt(`${front}/left`), "1");

  await fetch(`${web}/pause`);
  await fetch(`${web}/end`);
  await rejects(fetch(`${front}/orders`, { method: "POST", body: "milk", signal: AbortSignal.timeout(300) }));
  await sleep(700);
  equal(await textAt(`${web}/orders/count`), "1");

  await rejects(textAt(`${front}/half`, { signal: AbortSignal.timeout(5000) }), ({ name }) => name !== "TimeoutError");
});

test("the signed-in address reaches an app that listens on IPv6 only", async (t) => {
  const { app } = project(t, { "site.ts": SITE, "signed-in.ts": SIGNED_IN }, `ports: { web: ${PORT}, signedIn: ${PORT + 100} }, services: {
    web: ({ ports }) => ({ env: { PORT: ports.web, HOSTNAME: "::1" }, command: bun(file("site.ts")), health: "/count" }),
    signedIn: ({ at }) => ({ signedIn: file("signed-in.ts"), target: at("web") }),
  }`);
  const { origins, ...run } = app("up");
  equal(run.code, 0, JSON.stringify(run));
  equal(JSON.parse(await textAt(`${origins.signedIn}/list`)).path, "/list");
});

test("up fails when nobody can sign in", (t) => {
  const { app } = project(t, { "site.ts": SITE, "signed-in.ts": `export const signedIn = { signIn: async () => ({ cookies: { session: "" } }) };` }, `ports: { web: ${PORT}, signedIn: ${PORT + 100} }, services: {
    web: ({ ports }) => ({ env: { PORT: ports.web }, command: bun(file("site.ts")), health: "/count" }),
    signedIn: ({ at }) => ({ signedIn: file("signed-in.ts"), target: at("web"), timeout: 2000 }),
  }`);
  const { code, error } = app("up");
  equal(code, 1);
  match(error, /signedIn did not start: HTTP 503 from \/__proxy\/health/u);
});

test("a build that has just ended well counts as passed, before its exit code has arrived", async (t) => {
  const root = tree(t, { "package.json": "{}" });
  let held;
  const { hasPassed } = await startProcess({ command: ["sleep", "0.2"], cwd: root, log: join(root, "log"), keep: (started) => { held = started; } });
  while (isRunning(held)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5);
  equal(await hasPassed(), true);
});
