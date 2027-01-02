import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { expect, test } from "vitest";

const cli = path.join(import.meta.dirname, "../../src/cli.ts");
const PLANTED = "postgres://db.planted.example/live";
const passes = 'import { test } from "vitest";\ntest("a", () => {});\n';

function run(files: Readonly<Record<string, string>>, command = [cli, "test"]) {
  const folder = mkdtempSync(path.join(tmpdir(), "jigo-"));
  try {
    mkdirSync(path.join(folder, "e2e"));
    mkdirSync(path.join(folder, "node_modules"));
    for (const [name, text] of Object.entries({
      "jigo.json": '{ "test": {} }',
      ...files,
    })) {
      writeFileSync(path.join(folder, name), text);
    }
    const { stdout, stderr, status } = spawnSync("bun", command, {
      cwd: folder,
      encoding: "utf8",
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        NODE_ENV: "production",
        DATABASE_URL: PLANTED,
        SHELL_URL: PLANTED,
      },
    });
    return { text: `${stdout}${stderr}`, status };
  } finally {
    rmSync(folder, { recursive: true });
  }
}

const settings = (value: Readonly<Record<string, unknown>>) => ({
  "jigo.json": JSON.stringify({ test: value }),
  "a.test.ts": passes,
});

test("no address from the shell or a .env file reaches a test, or a Bun that it starts", () => {
  expect.hasAssertions();
  const names = [
    ".env",
    ".env.local",
    ".env.test",
    ".env.test.local",
    ".env.production",
  ];
  const { text, status } = run({
    ...Object.fromEntries(
      names.map((name) => [
        name,
        `DATABASE_URL=${PLANTED}\nNODE_ENV=production\nFILE_URL=${PLANTED}\n`,
      ]),
    ),
    "jigo.json": JSON.stringify({
      test: { DATABASE_URL: "postgres://127.0.0.1:5432/test" },
    }),
    "a.test.ts": `import { test } from "vitest";
test("a", () => {
  console.log("own", JSON.stringify(process.env));
  const child = Bun.spawnSync([process.execPath, "-e", "console.log('child', JSON.stringify(process.env))"]);
  console.log(child.stdout.toString());
});
`,
  });
  expect(status, text).toBe(0);
  expect(text).not.toMatch(/planted/u);
  for (const who of ["own", "child"]) {
    const line =
      text.split("\n").find((each) => each.startsWith(`${who} `)) ?? "";
    const seen = JSON.parse(line.slice(who.length));
    expect(seen.DATABASE_URL).toBe("postgres://127.0.0.1:5432/test");
    expect(seen.NODE_ENV).toBe("test");
  }
});

test.each([
  ["DATABASE_URL", PLANTED],
  ["DATABASE_URL", "postgres://user:pass@10.0.0.5:5432/test"],
  ["DATABASE_URL", "postgres://fake.test/test"],
  ["DATABASE_URLS", "postgres://127.0.0.1/test,postgres://db.example.com/test"],
  ["MONGO_URL", "mongodb://127.0.0.1:27017,db.example.com:27017/test"],
  ["MONGO_URL", "mongodb+srv://cluster.example.com/test"],
  ["DB_HOST", "db.example.com"],
  ["DB_HOSTNAME", "db.example.com"],
  [
    "DATABASE_URLS",
    "postgres://127.0.0.1/test, postgres://db.example.com/test",
  ],
  ["S3_ENDPOINT", "db.example.com:9000"],
  ["API_URL", "https://api.example.com"],
])("refuses to start with %s %s", (name, value) => {
  expect.hasAssertions();
  const { text, status } = run(settings({ [name]: value }));
  expect(status).toBe(1);
  expect(text).toMatch(/Tests use only this machine/u);
  expect(text).not.toMatch(/pass/u);
});

test.each([
  ["DATABASE_URL", "postgres://127.0.0.1/test?host=db.example.com"],
  ["DATABASE_URL", "host=db.example.com dbname=live"],
  ["PGDATABASE", "live"],
  ["PGHOST", "127.0.0.1"],
  ["MYSQL_DATABASE", "live"],
])("refuses to start with a second way in: %s %s", (name, value) => {
  expect.hasAssertions();
  const { text, status } = run(settings({ [name]: value }));
  expect(status).toBe(1);
  expect(text).toMatch(/without a separate host or database name/u);
});

test.each(["postgres://127.0.0.1:5432/live", "postgres://127.0.0.1:5432"])(
  "refuses to start with %s",
  (value) => {
    expect.hasAssertions();
    const { text, status } = run(settings({ DATABASE_URL: value }));
    expect(status).toBe(1);
    expect(text).toMatch(/Put "test" in the database name/u);
  },
);

const FAKES = `import { expect, test } from "vitest";
import { fake } from "${path.join(import.meta.dirname, "../../tools/fakes/fake.ts")}";
fake("GET https://api.test/all", () => Response.json("all"));
const read = async (path, init) => (await fetch("https://api.test/" + path, init)).json();
`;

test("a fake answers as the real fetch does", () => {
  expect.hasAssertions();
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
test("never hears of a call that was cancelled before it began", async () => {
  const heard = [];
  fake("GET https://api.test/cancelled", () => heard.push("call"));
  const reason = new Error("changed my mind");
  await expect(read("cancelled", { signal: AbortSignal.abort(reason) })).rejects.toBe(reason);
  await expect(read("cancelled", { signal: AbortSignal.abort() })).rejects.toThrow(expect.objectContaining({ name: "AbortError" }));
  expect(heard).toEqual([]);
});
`,
  });
  expect(status, text).toBe(0);
});

test("a call without a fake fails the run, even when the code hides it", () => {
  expect.hasAssertions();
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
  expect(status).toBe(1);
  expect(text).not.toMatch(/secret/u);
  expect(text).toMatch(
    /Add a fake for each:\nGET https:\/\/api\.test\/users\/7\nGET https:\/\/api\.test\/all/u,
  );
});

test.each([
  '{ "DATABASE_URL": "postgres://127.0.0.1:5432/test" }',
  '{ "test": {}, "lint": {} }',
  '{ "test": "a" }',
  "[]",
  "",
  "{",
])("refuses a jigo.json with something beside the part test: %s", (text) => {
  expect.hasAssertions();
  const answer = run({ "jigo.json": text, "a.test.ts": passes });
  expect(answer.status).toBe(1);
  expect(answer.text).toMatch(
    /jigo\.json: Write valid JSON, with the settings of the tests in one part, test/u,
  );
});

test("starts with addresses on this machine and faked websites", () => {
  expect.hasAssertions();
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
  expect(status, text).toBe(0);
});

test.each<[name: string, body: string, message: RegExp]>([
  ["no test", "test.each([])('a', () => {});", /No test ran/u],
  [
    "a skipped test",
    "test('a', () => {}); test('b', { skip: true }, () => {});",
    /a test was skipped/u,
  ],
])("a run with %s is not green", (_name, body, message) => {
  expect.hasAssertions();
  for (const options of [[], ["--timeout", "2000"], ["--reporter=dots"]]) {
    const { text, status } = run(
      { "a.test.ts": `import { test } from "vitest";\n${body}\n` },
      [cli, "test", ...options],
    );
    expect(status, text).toBe(1);
    expect(text).toMatch(message);
  }
});

test("a call that only a clean-up makes is not green", () => {
  expect.hasAssertions();
  const { text, status } = run({
    "a.test.ts": `import { onTestFinished, test } from "vitest";
test("a", () => { onTestFinished(() => { void fetch("https://api.test/undo").catch(() => {}); }); });
`,
    "b.test.ts": passes,
  });
  expect(status, text).toBe(1);
  expect(text).toMatch(/Nothing answers these calls.*\n.*api\.test\/undo/u);
});

test("a bare bun test stops", () => {
  expect.hasAssertions();
  const sealed = path.join(import.meta.dirname, "../../src/commands/sealed.ts");
  const { text, status } = run({ "a.test.ts": passes }, [
    "test",
    "--preload",
    sealed,
  ]);
  expect(status).toBe(1);
  expect(text).toMatch(/Run them with: jigo test/u);
});

test("no run tries a failed test again or runs tests at the same time, neither by its settings nor by its command", () => {
  expect.hasAssertions();
  const files = { "a.test.ts": passes };
  const retries: [more: Record<string, string>, ...args: string[]][] = [
    [{ "bunfig.toml": "[test]\nretry = 1\n" }],
    [{}, "--retry=1"],
    [{}, "--retry", "1"],
  ];
  for (const [more, ...args] of retries) {
    const { text, status } = run({ ...files, ...more }, [cli, "test", ...args]);
    expect(status, text).toBe(1);
    expect(text).toMatch(/Delete retry/u);
  }
  const together: [more: Record<string, string>, ...args: string[]][] = [
    [{ "bunfig.toml": "[test]\nconcurrentTestGlob = '**/a.test.ts'\n" }],
    [{}, "--concurrent"],
  ];
  for (const [more, ...args] of together) {
    const { text, status } = run({ ...files, ...more }, [cli, "test", ...args]);
    expect(status, text).toBe(1);
    expect(text).toMatch(/Delete concurrent/u);
  }
  const { text, status } = run(
    { ...files, "bunfig.toml": "[test]\ntimeout = 9000\n" },
    [cli, "test", "a.test.ts"],
  );
  expect(status, text).toBe(0);
});

test("browser tests stay out, and a failing test cannot be left out", () => {
  expect.hasAssertions();
  const { text, status } = run({
    "bunfig.toml": '[test]\npathIgnorePatterns = ["b.test.ts"]\n',
    "a.test.ts": passes,
    "b.test.ts":
      'import { test } from "vitest";\ntest("b", () => { throw new Error("found"); });\n',
    "e2e/c.test.ts": 'throw new Error("a browser test ran");\n',
  });
  expect(status).not.toBe(0);
  expect(text).toMatch(/found/u);
  expect(text).not.toMatch(/a browser test ran/u);
});

test("no command runs in a subfolder, where it would miss the settings or most files", () => {
  expect.hasAssertions();
  const top = mkdtempSync(path.join(tmpdir(), "jigo-"));
  try {
    const folder = path.join(top, "apps/api");
    mkdirSync(folder, { recursive: true });
    spawnSync("git", ["init", "--quiet", top]);
    const files = {
      "a.test.ts": passes,
      "messy.ts": "export const a   =  1\n",
    };
    for (const [name, text] of Object.entries(files)) {
      writeFileSync(path.join(folder, name), text);
    }
    writeFileSync(path.join(top, "jigo.json"), '{ "test": {} }');
    for (const command of ["test", "check", "fix"]) {
      const { stdout, stderr, status } = spawnSync("bun", [cli, command], {
        cwd: folder,
        encoding: "utf8",
      });
      expect(status, command).toBe(1);
      expect(stderr).toMatch(/from the root of the project/u);
      expect(stdout + stderr).not.toMatch(/1 pass/u);
    }
    expect(readFileSync(path.join(folder, "messy.ts"), "utf8")).toBe(
      files["messy.ts"],
    );
  } finally {
    rmSync(top, { recursive: true });
  }
});
