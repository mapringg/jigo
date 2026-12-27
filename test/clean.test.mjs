import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const cli = join(import.meta.dirname, "../src/cli.ts");
const PLANTED = "postgres://db.planted.example/live";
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
process.loadEnvFile(".env");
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
  ["PGHOSTADDR", "192.0.2.55"],
  ["S3_ENDPOINT", "db.example.com:9000"],
  ["API_URL", "https://api.example.com"],
])
  test(`refuses to start with ${name} ${value}`, () => {
    const { text, status } = run(settings({ [name]: value }));
    assert.equal(status, 1);
    assert.match(text, /Tests use only this machine|as part of one address/);
    assert.doesNotMatch(text, /pass/);
  });

for (const [value, message] of [
  ["postgres://127.0.0.1:5432/live#test", /Put "test" in the database name/],
  ["postgres://127.0.0.1:5432/live", /Put "test" in the database name/],
  ["postgres://127.0.0.1/test", /Add the port/],
])
  test(`refuses to start with ${value}`, () => {
    const { text, status } = run(settings({ DATABASE_URL: value }));
    assert.equal(status, 1);
    assert.match(text, message);
  });

test("never runs open: without a way to close the network, no test starts", () => {
  const folder = mkdtempSync(join(tmpdir(), "jigo-"));
  const { stdout } = spawnSync("which", ["bun"], { encoding: "utf8" });
  const { stderr, status } = spawnSync(stdout.trim(), [cli, "test"], { cwd: folder, encoding: "utf8", env: { PATH: "/nowhere" } });
  rmSync(folder, { recursive: true });
  assert.equal(status, 1);
  assert.match(stderr, /Tests did not start.*Do both|does not work on this Mac/s);
});

test("only the database in the settings can be reached, whatever the client", async () => {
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
  await quiet(() => Bun.spawn(["curl", "-s", url]).exited);
  await new Promise((resolve) => connect(${store.address().port}, "127.0.0.1").once("data", resolve));
});
`,
  );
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
  if (process.platform === "linux") assert.deepEqual(hits, [1, undefined]);
});

test("a fake answers fetch, and a call without one fails the test even when the code hides it", () => {
  const { text } = run({
    "node_modules/x": "",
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
  assert.match(text, /3 pass/);
  assert.match(text, /2 fail/);
  assert.match(text, /Nothing answers this call: GET https:\/\/api\.test\/users\/7\. Add fake/);
  assert.match(text, /\(fail\) other file/);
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
test("a", () => { onTestFinished(async () => { await fetch("https://api.test/undo").catch(() => {}); }); });
`,
    "b.test.ts": passes,
  });
  assert.equal(status, 1, text);
  assert.match(text, /Nothing answers: GET https:\/\/api\.test\/undo/);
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
