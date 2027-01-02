import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, writeFileSync } from "node:fs";
import { connect } from "node:net";
import path from "node:path";
import { text as wholeOf } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";

import { expect, onTestFinished, test } from "vitest";

import { tree } from "../tree.ts";

const APP = JSON.stringify(
  path.join(import.meta.dirname, "../..", "tools/launcher/app.ts"),
);
const AT_THE_END = "Run down when you finish.";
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
