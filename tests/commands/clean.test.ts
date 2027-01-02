import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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

test("a call without a fake fails the run, even when the code hides it", () => {
  expect.hasAssertions();
  const { text, status } = run({
    "a.test.ts": `${FAKES}
test("answers", async () => { fake("GET https://api.test/users/:id", () => Response.json(1)); await read("users/7"); });
test("forgets", async () => { await read("users/7").catch(() => {}); });
test("keeps shared", async () => { expect(await read("all")).toBe("all"); });
`,
    "b.test.ts": `import { test } from "vitest";
test("other file", async () => { await fetch("https://api.test/all?token=secret").catch(() => {}); await fetch("https://api.example.com/").catch(() => {}); });
`,
  });
  expect(status).toBe(1);
  expect(text).not.toMatch(/secret/u);
  expect(text).toMatch(
    /Add a fake for each:\nGET https:\/\/api\.test\/users\/7\nGET https:\/\/api\.test\/all\nGET https:\/\/api\.example\.com\//u,
  );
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

test("a run with a skipped test is not green", () => {
  expect.hasAssertions();
  const { text, status } = run({
    "a.test.ts": `${passes}test.skip("b", () => {});`,
  });
  expect(status).toBe(1);
  expect(text).toMatch(/a test was skipped/u);
});
