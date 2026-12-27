import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const cli = join(import.meta.dirname, "../src/cli.ts");

function run(files) {
  const folder = mkdtempSync(join(tmpdir(), "jigo-"));
  try {
    mkdirSync(join(folder, "e2e"));
    for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
    const { stdout, stderr, status } = spawnSync("bun", [cli, "test"], {
      cwd: folder,
      encoding: "utf8",
      env: { PATH: process.env.PATH },
    });
    return { text: `${stdout}${stderr}`, status };
  } finally {
    rmSync(folder, { recursive: true });
  }
}

test("a project's .env opens neither the network nor the real database", () => {
  const { text, status } = run({
    ".env": "NODE_ENV=production\nJIGO_TEST_INSIDE=1\n",
    "a.test.ts": `import { networkInterfaces } from "node:os";
import { test } from "vitest";
test("a", () => console.log("mode", process.env.NODE_ENV, Object.keys(networkInterfaces()).filter((name) => name !== "lo").length));
`,
  });
  assert.equal(status, 0, text);
  assert.match(text, /^mode test 0$/m);
});

test("browser tests stay out, and a failing test cannot be left out", () => {
  const { text, status } = run({
    "bunfig.toml": '[test]\npathIgnorePatterns = ["b.test.ts"]\n',
    "a.test.ts": 'import { test } from "vitest";\ntest("a", () => {});\n',
    "b.test.ts": 'import { test } from "vitest";\ntest("b", () => { throw new Error("found"); });\n',
    "e2e/c.test.ts": 'throw new Error("a browser test ran");\n',
  });
  assert.notEqual(status, 0);
  assert.match(text, /found/);
  assert.doesNotMatch(text, /a browser test ran/);
});
