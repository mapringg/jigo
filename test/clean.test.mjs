import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
    for (const [name, text] of Object.entries({ "test-settings.json": "{}", ...files })) writeFileSync(join(folder, name), text);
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
  ["DATABASE_URL", "postgres://fake.test/test"],
  ["DATABASE_URLS", "postgres://127.0.0.1/test,postgres://db.example.com/test"],
  ["MONGO_URL", "mongodb://127.0.0.1:27017,db.example.com:27017/test"],
  ["MONGO_URL", "mongodb+srv://cluster.example.com/test"],
  ["DB_HOST", "db.example.com"],
  ["DB_HOSTNAME", "db.example.com"],
  ["DATABASE_URLS", "postgres://127.0.0.1/test, postgres://db.example.com/test"],
  ["S3_ENDPOINT", "db.example.com:9000"],
  ["API_URL", "https://api.example.com"],
])
  test(`refuses to start with ${name} ${value}`, () => {
    const { text, status } = run(settings({ [name]: value }));
    assert.equal(status, 1);
    assert.match(text, /Tests use only this machine/);
    assert.doesNotMatch(text, /pass/);
  });

for (const [name, value] of [
  ["DATABASE_URL", "postgres://127.0.0.1/test?host=db.example.com"],
  ["DATABASE_URL", "host=db.example.com dbname=live"],
  ["PGDATABASE", "live"],
  ["PGHOST", "127.0.0.1"],
  ["MYSQL_DATABASE", "live"],
])
  test(`refuses to start with a second way in: ${name} ${value}`, () => {
    const { text, status } = run(settings({ [name]: value }));
    assert.equal(status, 1);
    assert.match(text, /without a separate host or database name/);
  });

for (const value of ["postgres://127.0.0.1:5432/live", "postgres://127.0.0.1:5432"])
  test(`refuses to start with ${value}`, () => {
    const { text, status } = run(settings({ DATABASE_URL: value }));
    assert.equal(status, 1);
    assert.match(text, /Put "test" in the database name/);
  });

const FAKES = `import { expect, test } from "vitest";
import { fake } from "${join(import.meta.dirname, "../src/fake.ts")}";
fake("GET https://api.test/all", () => Response.json("all"));
const read = async (path, init) => (await fetch("https://api.test/" + path, init)).json();
`;

test("a fake answers as the real fetch does", () => {
  const { text, status } = run({
    "a.test.ts": `${FAKES}
test("answers", async () => {
  fake("GET https://api.test/users/:id", (_, { id }) => Response.json(id));
  fake("POST https://api.test/users/:id", async (request) => Response.json(await request.json()));
  expect(await read("users/7?a=1")).toBe("7");
  expect(await read("users/7", { method: "POST", body: '{"a":1}' })).toEqual({ a: 1 });
  expect(await read("all")).toBe("all");
});
test("answers any method, and leaves the rest to an older fake", async () => {
  fake("ALL https://api.test/a", async (request) => Response.json(await request.json()));
  const once = [Response.json("once")];
  fake("PUT https://api.test/a", async (request) => { await request.text(); return once.shift(); });
  const put = { method: "PUT", body: "2" };
  expect([await read("a", put), await read("a", put), await read("a", { method: "POST", body: "3" })]).toEqual(["once", 2, 3]);
});
test("fails and redirects as the real fetch does", async () => {
  fake("GET https://api.test/off", () => Response.error());
  fake("GET https://api.test/moved", () => Response.redirect("https://api.test/all"));
  await expect(fetch("https://api.test/off")).rejects.toThrow(TypeError);
  await expect(fetch("https://api.test/moved", { redirect: "error" })).rejects.toThrow(TypeError);
  expect(await fetch("https://api.test/moved", { redirect: "manual" })).toMatchObject({ status: 302, url: "https://api.test/moved" });
});
test("stops waiting", async () => {
  fake("GET https://api.test/slow", () => new Promise(() => {}));
  await expect(read("slow", { signal: AbortSignal.timeout(5) })).rejects.toThrow("timed out");
});
`,
  });
  assert.equal(status, 0, text);
});

test("a call without a fake fails the run, even when the code hides it", () => {
  const { text, status } = run({
    "a.test.ts": `${FAKES}
test("answers", async () => { fake("GET https://api.test/users/:id", () => Response.json(1)); await read("users/7"); });
test("forgets", async () => { await read("users/7").catch(() => {}); });
test("keeps shared", async () => { expect(await read("all")).toBe("all"); });
`,
    "b.test.ts": `import { test } from "vitest";
test("other file", async () => { await fetch("https://api.test/all?token=secret").catch(() => {}); });
`,
  });
  assert.equal(status, 1);
  assert.doesNotMatch(text, /secret/);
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
      ORIGINS: "http://localhost:3000,http://localhost:3001",
      REDIS_HOST: "localhost",
      CACHE_HOST: "::1",
      SOCKET_URL: "postgres:///test",
      QUEUE_URL: "amqp://localhost:5672",
      MODEL: "small",
      DB_POOL_SIZE: 2,
      PGP_PRIVATE_KEY: "made-up",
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
    for (const options of [[], ["--timeout", "2000"], ["--reporter=dots"]]) {
      const { text, status } = run({ "a.test.ts": `import { test } from "vitest";\n${body}\n` }, [cli, "test", ...options]);
      assert.equal(status, 1, text);
      assert.match(text, message);
    }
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

test("a bare bun test stops", () => {
  const sealed = join(import.meta.dirname, "../src/sealed.ts");
  const { text, status } = run({ "a.test.ts": passes }, ["test", "--preload", sealed]);
  assert.equal(status, 1);
  assert.match(text, /Run them with: jigo test/);
});

test("no run tries a failed test again, neither by its settings nor by its command", () => {
  const files = { "a.test.ts": passes };
  for (const [more, ...args] of [[{ "bunfig.toml": "[test]\nretry = 1\n" }], [{}, "--retry=1"], [{}, "--retry", "1"]]) {
    const { text, status } = run({ ...files, ...more }, [cli, "test", ...args]);
    assert.equal(status, 1, text);
    assert.match(text, /Delete retry/);
  }
  const { text, status } = run({ ...files, "bunfig.toml": "[test]\ntimeout = 9000\n" }, [cli, "test", "a.test.ts"]);
  assert.equal(status, 0, text);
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

test("no command runs in a subfolder, where it would miss the settings or most files", () => {
  const top = mkdtempSync(join(tmpdir(), "jigo-"));
  try {
    const folder = join(top, "apps/api");
    mkdirSync(folder, { recursive: true });
    spawnSync("git", ["init", "--quiet", top]);
    const files = { "a.test.ts": passes, "messy.ts": "export const a   =  1\n" };
    for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
    writeFileSync(join(top, "test-settings.json"), "{}");
    for (const command of ["test", "check", "fix"]) {
      const { stdout, stderr, status } = spawnSync("bun", [cli, command], { cwd: folder, encoding: "utf8" });
      assert.equal(status, 1, command);
      assert.match(stderr, /from the root of the project/);
      assert.doesNotMatch(stdout + stderr, /1 pass/);
    }
    assert.equal(readFileSync(join(folder, "messy.ts"), "utf8"), files["messy.ts"]);
  } finally {
    rmSync(top, { recursive: true });
  }
});
