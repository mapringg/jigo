import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const cli = join(import.meta.dirname, "../src/cli.ts");
const PLANTED = "postgres://db.planted.example/live";
const isMac = process.platform === "darwin";
/** These prove the block, which only Linux has. */
const linux = { skip: isMac };
const passes = 'import { test } from "vitest";\ntest("a", () => {});\n';

function run(files, command = [cli, "test"]) {
  const folder = mkdtempSync(join(tmpdir(), "jigo-"));
  try {
    mkdirSync(join(folder, "e2e"));
    mkdirSync(join(folder, "node_modules"));
    for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
    const { stdout, stderr, status } = spawnSync("bun", command, {
      cwd: folder,
      encoding: "utf8",
      env: { PATH: process.env.PATH, HOME: process.env.HOME, NODE_ENV: "production", DATABASE_URL: PLANTED, SHELL_URL: PLANTED },
    });
    return { text: `${stdout}${stderr}`, status };
  } finally {
    rmSync(folder, { recursive: true });
  }
}

const settings = (value) => ({ "test-settings.json": JSON.stringify(value), "a.test.ts": passes });

test("no address from the shell or a .env file reaches a test, or a Bun that it starts", () => {
  const names = [".env", ".env.local", ".env.test", ".env.test.local", ".env.production"];
  const { text, status } = run({
    ...Object.fromEntries(
      names.map((name) => [name, `DATABASE_URL=${PLANTED}\nNODE_ENV=production\nFILE_URL=${PLANTED}\n`]),
    ),
    "test-settings.json": JSON.stringify({ DATABASE_URL: "postgres://127.0.0.1:5432/test" }),
    "a.test.ts": `import { test } from "vitest";
${isMac ? "" : 'process.loadEnvFile(".env");'}
test("a", () => {
  console.log("own", JSON.stringify(process.env));
  const child = Bun.spawnSync([process.execPath, "-e", "console.log('child', JSON.stringify(process.env))"]);
  console.log(child.stdout.toString());
});
`,
  });
  assert.equal(status, 0, text);
  assert.doesNotMatch(text, /planted/);
  for (const who of ["own", "child"]) {
    const seen = JSON.parse(text.match(new RegExp(`^${who} (.*)$`, "m"))[1]);
    assert.equal(seen.DATABASE_URL, "postgres://127.0.0.1:5432/test");
    assert.equal(seen.NODE_ENV, "test");
  }
});

for (const [name, value] of [
  ["DATABASE_URL", PLANTED],
  ["DATABASE_URL", "postgres://user:pass@10.0.0.5:5432/test"],
  ["DATABASE_URL", "postgres://127.0.0.1@db.example.com/test"],
  ["DATABASE_URL", "postgres://localhost/test?host=db.example.com"],
  ["DATABASE_URL", "postgres://fake.test/test"],
  ["DATABASE_URL", "host=db.example.com dbname=test"],
  ["MONGO_URL", "mongodb://127.0.0.1:27017,db.example.com:27017/test"],
  ["MONGO_URL", "mongodb+srv://cluster.example.com/test"],
  ["DATABASE_URL", "postgres://localhost:5432/test?%68ost=db.example.com"],
  ["DATABASE_URL", "host = db.example.com dbname = test"],
  ["DB_HOST", "db.example.com"],
  ["HOST", "db.example.com"],
  ["DATABASE_URL", "postgres://127.0.0.1:5432/test?dbname=live"],
  ...["PGHOST", "PGPORT", "PGDATABASE", "PGUSER", "PGSERVICE", "POSTGRES_DB", "MYSQL_HOST", "MYSQL_PORT", "MYSQL_DATABASE", "MONGO_DB"].map(
    (name) => [name, name.endsWith("HOST") ? "127.0.0.1" : "live"],
  ),
  ["PGHOSTADDR", "192.0.2.55"],
  ["DB_SERVER", "127.0.0.1"],
  ["DB_CATALOG", "live"],
  ["DATABASE_URL", "sqlite:live.sqlite"],
  ["DATABASE_URL", "live.sqlite"],
  ["STORE", "file:live"],
  ["STORE", "data/live.db"],
  ["S3_ENDPOINT", "db.example.com:9000"],
  ["API_URL", "https://api.example.com"],
])
  test(`refuses to start with ${name} ${value}`, () => {
    const { text, status } = run(settings({ [name]: value }));
    assert.equal(status, 1);
    assert.match(text, /Tests use only this machine|write the whole address in one setting/);
    assert.doesNotMatch(text, /pass/);
  });

for (const [value, message] of [
  ["postgres://127.0.0.1:5432/live#test", /Put "test" in the database name/],
  ["postgres://127.0.0.1:5432/live", /Put "test" in the database name/],
  ["postgres://127.0.0.1/test", /Add the port/],
  ["postgres://127.0.0.1:5432/test,postgres://127.0.0.1:5432/live", /Write one address in each setting/],
  ["http://a.test,postgres://127.0.0.1:5432/live", /Write one address in each setting/],
])
  test(`refuses to start with ${value}`, () => {
    const { text, status } = run(settings({ DATABASE_URL: value }));
    assert.equal(status, 1);
    assert.match(text, message);
  });

test("never runs open: without a way to close the network, no test starts", linux, () => {
  const folder = mkdtempSync(join(tmpdir(), "jigo-"));
  for (const name of ["bun", "find"]) {
    const { stdout } = spawnSync("which", [name], { encoding: "utf8" });
    symlinkSync(stdout.trim(), join(folder, name));
  }
  const { stderr, status } = spawnSync(join(folder, "bun"), [cli, "test"], { cwd: folder, encoding: "utf8", env: { PATH: folder } });
  rmSync(folder, { recursive: true });
  assert.equal(status, 1);
  assert.match(stderr, /Tests did not start.*do both/s);
});

test("only the database in the settings can be reached, whatever the client", linux, async () => {
  const listen = () =>
    new Promise((resolve) => {
      const server = createServer((socket) => {
        server.hits = (server.hits ?? 0) + 1;
        socket.on("error", () => {});
        socket.end("HTTP/1.1 200 OK\r\ncontent-length: 0\r\nconnection: close\r\n\r\n");
      }).listen(0, "127.0.0.1", () => resolve(server));
    });
  const [store, other] = await Promise.all([listen(), listen()]);
  const folder = mkdtempSync(join(tmpdir(), "jigo-"));
  const address = `127.0.0.1:${store.address().port}`;
  const away = `127.0.0.1:${other.address().port}`;
  writeFileSync(join(folder, "test-settings.json"), JSON.stringify({ DATABASE_URL: `postgres://${address}/test` }));
  writeFileSync(
    join(folder, "a.test.ts"),
    `import { connect } from "node:net";
import { test } from "vitest";
const url = "http://${away}/";
const quiet = async (go) => Promise.race([Promise.resolve().then(go).catch(() => {}), Bun.sleep(400)]);
test("a", async () => {
  await quiet(() => Bun.fetch(url));
  await quiet(() => new Bun.SQL("postgres://a:b@${away}/x")\`select 1\`);
  await quiet(() => new Bun.RedisClient("redis://${away}").get("a"));
  await quiet(() => new Worker(URL.createObjectURL(new Blob([\`fetch("\${url}")\`]))));
  await quiet(() => Bun.spawn([process.execPath, "-e", "await fetch('" + url + "')"]).exited);
  await new Promise((resolve) => connect(${store.address().port}, "127.0.0.1").once("data", resolve));
});
`,
  );
  // Without the block, every way gets through. So a stopped one was refused, not merely broken.
  const open = spawn("bun", ["test"], { cwd: folder });
  await new Promise((resolve) => open.once("close", resolve));
  assert.ok(other.hits >= 5, `only ${other.hits} ways were tried`);
  [store.hits, other.hits] = [0, 0];
  const child = spawn("bun", [cli, "test"], { cwd: folder });
  let text = "";
  child.stdout.on("data", (part) => (text += part));
  child.stderr.on("data", (part) => (text += part));
  const status = await new Promise((resolve) => child.once("close", resolve));
  const hits = [store.hits, other.hits];
  store.close();
  other.close();
  rmSync(folder, { recursive: true });
  assert.equal(status, 0, text);
  assert.deepEqual(hits, [1, 0]);
});

test("a fake answers fetch, and a call without one fails the run even when the code hides it", () => {
  const { text, status } = run({
    "a.test.ts": `import { expect, test } from "vitest";
import { fake } from "${join(import.meta.dirname, "../src/fake.ts")}";
fake("GET https://api.test/all", () => Response.json("all"));
const read = async (path, init) => (await fetch("https://api.test/" + path, init)).json();
test("answers", async () => {
  fake("GET https://api.test/users/:id", (_, { id }) => Response.json(id));
  fake("POST https://api.test/users/:id", async (request) => Response.json(await request.json()));
  expect(await read("users/7?a=1")).toBe("7");
  expect(await read("users/7", { method: "POST", body: '{"a":1}' })).toEqual({ a: 1 });
  expect(await read("all")).toBe("all");
});
test("stops waiting", async () => {
  fake("GET https://api.test/slow", () => new Promise(() => {}));
  await expect(read("slow", { signal: AbortSignal.timeout(5) })).rejects.toThrow("timed out");
});
test("forgets", async () => { await read("users/7").catch(() => {}); });
test("keeps shared", async () => { expect(await read("all")).toBe("all"); });
`,
    "b.test.ts": `import { test } from "vitest";
test("other file", async () => { await fetch("https://api.test/all").catch(() => {}); });
`,
  });
  assert.equal(status, 1);
  assert.match(text, /Add a fake for each:\nGET https:\/\/api\.test\/users\/7\nGET https:\/\/api\.test\/all/);
});

test("starts with addresses on this machine and faked websites", () => {
  const { text, status } = run(
    settings({
      DATABASE_URL: "postgres://user:p%40ss@localhost:5432/test",
      MONGO_URL: "mongodb://127.0.0.1:27017,localhost:27018/test?replicaSet=a",
      DIRECT_URL: "postgres://localhost:5432/test",
      REDIS_URL: "redis://127.0.0.1:6379",
      API_URL: "https://central.test/v1",
      MODEL: "small",
      DB_POOL_SIZE: 2,
      LISTEN_HOST: "127.0.0.1",
    }),
  );
  assert.equal(status, 0, text);
});

for (const [name, body, message] of [
  ["no test", "test.each([])('a', () => {});", /No test ran/],
  ["a skipped test", "test('a', () => {}); test('b', { skip: true }, () => {});", /a test was skipped/],
])
  test(`a run with ${name} is not green`, () => {
    const { text, status } = run({ "a.test.ts": `import { test } from "vitest";\n${body}\n` });
    assert.equal(status, 1, text);
    assert.match(text, message);
  });

test("a call that only a clean-up makes is not green", () => {
  const { text, status } = run({
    "a.test.ts": `import { onTestFinished, test } from "vitest";
test("a", () => { onTestFinished(() => { void fetch("https://api.test/undo").catch(() => {}); }); });
`,
    "b.test.ts": passes,
  });
  assert.equal(status, 1, text);
  assert.match(text, /Nothing answers these calls.*\n.*api\.test\/undo/);
});

test("a run that is killed, or that never loaded the fake, is not green", () => {
  const killed = run({
    "a.test.ts": `import { test } from "vitest";
test("a", async () => { await fetch("https://api.test/off").catch(() => {}); process.kill(process.pid, "SIGKILL"); });
`,
  });
  assert.notEqual(killed.status, 0);
  assert.match(killed.text, /api\.test\/off/);
  const early = run({ "bunfig.toml": '[test]\npreload = ["./leave.ts"]\n', "leave.ts": "process.exit(0);\n", "a.test.ts": passes });
  assert.notEqual(early.status, 0);
});

test("no .env file can be read: in the workspace, above it, behind a link, by a preload or a child", linux, () => {
  const top = mkdtempSync(join(homedir(), ".cache/jigo-"));
  try {
    const project = join(top, "work/project");
    mkdirSync(join(project, "apps/api"), { recursive: true });
    const planted = "PLANTED=yes\n";
    const files = [".env", ".env.local", "apps/api/.env", "apps/api/.env.production", "../.env", "../../.env.local"];
    for (const file of files) writeFileSync(join(project, file), planted);
    writeFileSync(join(top, "real-settings"), planted);
    symlinkSync(join(top, "real-settings"), join(project, "apps/.env"));
    writeFileSync(join(project, ".env.example"), "EXAMPLE=yes\n");
    writeFileSync(join(project, "bunfig.toml"), '[test]\npreload = ["./load.ts"]\n');
    mkdirSync(join(top, "linked"));
    writeFileSync(join(top, "linked/.env"), planted);
    symlinkSync(join(top, "linked"), join(project, "config"));
    const read = [...files, "apps/.env", "config/.env", "../../real-settings", ".env.example"];
    writeFileSync(
      join(project, "load.ts"),
      `for (const file of ${JSON.stringify(read)}) { try { process.loadEnvFile(file); } catch {} }\n`,
    );
    writeFileSync(
      join(project, "a.test.ts"),
      `import { test } from "vitest";
const show = "console.log('seen', process.env.PLANTED ?? 'nothing', process.env.EXAMPLE)";
test("a", () => {
  console.log("seen", process.env.PLANTED ?? "nothing", process.env.EXAMPLE);
  console.log(Bun.spawnSync([process.execPath, "-e", "await import('./load.ts');" + show]).stdout.toString());
});
`,
    );
    const { stdout, stderr, status } = spawnSync("bun", [cli, "test"], { cwd: project, encoding: "utf8" });
    assert.equal(status, 0, stdout + stderr);
    assert.deepEqual((stdout + stderr).match(/^seen .*$/gm), ["seen nothing yes", "seen nothing yes"]);
  } finally {
    rmSync(top, { recursive: true });
  }
});

test("one address is the only way in: a client with no settings of its own asks for the test database", async () => {
  const asked = [];
  const store = createServer((socket) => {
    socket.on("error", () => {});
    socket.on("data", (part) => {
      const [, name] = part.toString("latin1").match(/database\0([^\0]*)/) ?? [];
      if (name) asked.push(name);
      // The client first asks for encryption, in 8 bytes.
      if (part.length === 8) socket.write("N");
      else socket.destroy();
    });
  });
  await new Promise((resolve) => store.listen(0, "127.0.0.1", resolve));
  const { port } = store.address();
  const folder = mkdtempSync(join(tmpdir(), "jigo-"));
  writeFileSync(join(folder, "test-settings.json"), JSON.stringify({ DATABASE_URL: `postgres://a:b@127.0.0.1:${port}/test` }));
  writeFileSync(join(folder, ".env"), "PGDATABASE=live\n");
  writeFileSync(
    join(folder, "a.test.ts"),
    `import { test } from "vitest";
test("a", async () => { await Promise.race([new Bun.SQL().connect().catch(() => {}), Bun.sleep(500)]); });
`,
  );
  const env = { ...process.env, PGHOST: "127.0.0.1", PGPORT: String(port), PGDATABASE: "live" };
  const child = spawn("bun", [cli, "test"], { cwd: folder, env });
  const status = await new Promise((resolve) => child.once("close", resolve));
  store.close();
  rmSync(folder, { recursive: true });
  assert.equal(status, 0);
  assert.ok(asked.length > 0);
  assert.deepEqual([...new Set(asked)], ["test"]);
});

test("a large answer arrives whole, also when the client has finished sending", linux, async () => {
  const size = 5_000_000;
  const store = createServer({ allowHalfOpen: true }, (socket) => {
    socket.on("error", () => {});
    socket.resume().on("end", () => socket.end(Buffer.alloc(size, 1)));
  });
  await new Promise((resolve) => store.listen(0, "127.0.0.1", resolve));
  const { port } = store.address();
  const folder = mkdtempSync(join(tmpdir(), "jigo-"));
  writeFileSync(join(folder, "test-settings.json"), JSON.stringify({ DATABASE_URL: `postgres://127.0.0.1:${port}/test` }));
  writeFileSync(
    join(folder, "a.test.ts"),
    `import { connect } from "node:net";
import { expect, test } from "vitest";
const read = async () => new Promise((resolve) => {
  let size = 0;
  const socket = connect({ host: "127.0.0.1", port: ${port}, allowHalfOpen: true });
  socket.on("data", (part) => { size += part.length; });
  socket.on("close", () => resolve(size));
  socket.on("end", () => socket.destroy());
  socket.end("x");
});
test("a", async () => {
  const sizes = await Promise.all(Array.from({ length: 40 }, read));
  expect(sizes.filter((size) => size !== ${size})).toEqual([]);
}, 20_000);
`,
  );
  const child = spawn("bun", [cli, "test"], { cwd: folder });
  let text = "";
  child.stderr.on("data", (part) => (text += part));
  const status = await new Promise((resolve) => child.once("close", resolve));
  store.close();
  rmSync(folder, { recursive: true });
  assert.equal(status, 0, text);
});

test("a bwrap that closes nothing is noticed, without asking the internet", linux, () => {
  const folder = mkdtempSync(join(homedir(), ".cache/jigo-"));
  try {
    writeFileSync(join(folder, "a.test.ts"), passes);
    writeFileSync(
      join(folder, "bwrap"),
      '#!/bin/bash\nwhile [ $# -gt 0 ]; do case $1 in */bun|true) exec "$@";; esac; shift; done\n',
      { mode: 0o755 },
    );
    const env = { ...process.env, PATH: `${folder}:${process.env.PATH}` };
    const { stdout, stderr, status } = spawnSync("bun", [cli, "test"], { cwd: folder, encoding: "utf8", env });
    assert.equal(status, 1);
    assert.match(stderr, /Tests did not start/);
    assert.doesNotMatch(stdout + stderr, /1 pass/);
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test("a search for .env files that fails stops the run", linux, () => {
  const folder = mkdtempSync(join(tmpdir(), "jigo-"));
  const start = (env) => {
    const { stdout, stderr, status } = spawnSync("bun", [cli, "test"], { cwd: folder, encoding: "utf8", env });
    assert.equal(status, 1);
    assert.match(stderr, /search for \.env files failed/);
    assert.doesNotMatch(stdout + stderr, /1 pass/);
  };
  try {
    writeFileSync(join(folder, "a.test.ts"), passes);
    const tools = join(folder, "tools");
    mkdirSync(tools);
    for (const name of ["bun", "bwrap", "true"]) {
      const { stdout } = spawnSync("which", [name], { encoding: "utf8" });
      symlinkSync(stdout.trim(), join(tools, name));
    }
    start({ PATH: tools });
    symlinkSync(folder, join(folder, "loop"));
    start(process.env);
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test("a project's own preload cannot keep the real fetch", () => {
  const { text, status } = run({
    "bunfig.toml": '[test]\npreload = "./keep.ts"\n',
    "keep.ts": "globalThis.kept = globalThis.fetch;\n",
    "a.test.ts": `import { test } from "vitest";
test("a", async () => { await globalThis.kept("https://api.test/kept").catch(() => {}); });
`,
  });
  assert.equal(status, 1, text);
  assert.match(text, /Nothing answers these calls.*\n.*api\.test\/kept/);
});

test("says on a Mac, and only there, that the network is not closed", () => {
  const { text, status } = run({ "a.test.ts": passes });
  assert.equal(status, 0, text);
  assert.equal(/network is not closed on this Mac/.test(text), isMac);
});

test("no setting gives Linux the way a Mac runs", linux, () => {
  const folder = mkdtempSync(join(tmpdir(), "jigo-"));
  try {
    writeFileSync(join(folder, "a.test.ts"), passes);
    const names = { platform: "darwin", OSTYPE: "darwin25", npm_config_platform: "darwin", RUNNER_OS: "macOS" };
    writeFileSync(join(folder, "test-settings.json"), JSON.stringify(names));
    for (const name of ["bun", "find"]) {
      const { stdout } = spawnSync("which", [name], { encoding: "utf8" });
      symlinkSync(stdout.trim(), join(folder, name));
    }
    const { stdout, stderr, status } = spawnSync(join(folder, "bun"), [cli, "test"], { cwd: folder, encoding: "utf8", env: { ...names, PATH: folder } });
    assert.equal(status, 1);
    assert.match(stderr, /Tests did not start/);
    assert.doesNotMatch(stdout + stderr, /1 pass|on this Mac/);
  } finally {
    rmSync(folder, { recursive: true });
  }
});

test("options that would bring real settings back are refused", () => {
  const { text, status } = run({ "a.test.ts": passes }, [cli, "test", "--env-file=.env"]);
  assert.equal(status, 1);
  assert.match(text, /does not take --env-file/);
});

test("a bare bun test stops", () => {
  const sealed = join(import.meta.dirname, "../src/sealed.ts");
  const { text, status } = run({ "a.test.ts": passes }, ["test", "--preload", sealed]);
  assert.equal(status, 1);
  assert.match(text, /Run them with: jigo test/);
});

test("browser tests stay out, and a failing test cannot be left out", () => {
  const { text, status } = run({
    "bunfig.toml": '[test]\npathIgnorePatterns = ["b.test.ts"]\n',
    "a.test.ts": passes,
    "b.test.ts": 'import { test } from "vitest";\ntest("b", () => { throw new Error("found"); });\n',
    "e2e/c.test.ts": 'throw new Error("a browser test ran");\n',
  });
  assert.notEqual(status, 0);
  assert.match(text, /found/);
  assert.doesNotMatch(text, /a browser test ran/);
});
