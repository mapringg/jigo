import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, readlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { tree } from "./tree.mjs";

const SAME = join(import.meta.dirname, "../src/same.ts");
const E2E = "E2E_TELEMETRY_DISABLED=1 bunx --bun --no-install e2e run";

const project = () => ({
  "package.json": JSON.stringify({ scripts: { test: "bun test", check: "jigo check" }, type: "module", name: "shop" }),
  "bunfig.toml": '[install]\nexact = true\n\n[test]\npreload = ["@mapringg/jigo/sealed"]\n',
  ".gitignore": "node_modules/\nspecial\n",
  ".claude/skills/verify-shop/SKILL.md": "# Verify\n",
  "apps/api/package.json": JSON.stringify({ name: "api", dependencies: { hono: "4.0.0" }, scripts: { dev: "bun dev.ts", start: "bun first.ts && bun src/server.ts" } }),
  "apps/web/package.json": JSON.stringify({ name: "web", dependencies: { "@tanstack/react-router": "1.0.0" }, scripts: { dev: "vite", preview: "vite preview", "maps:sync": "bun maps.ts" } }),
  "apps/web/e2e.config.ts": "export default {};\n",
});

function run(cwd, name) {
  const code = `const same = await import(${JSON.stringify(SAME)}); console.log(JSON.stringify((await same.${name}()) ?? []));`;
  const { status, stdout, stderr } = spawnSync("bun", ["-e", code], { cwd, encoding: "utf8" });
  assert.equal(status, 0, stderr);
  return JSON.parse(stdout);
}

test("fix writes what is the same in every project, and leaves what a person must decide", (t) => {
  const cwd = tree(t, project());
  const before = run(cwd, "sameProblems");
  for (const file of ["package.json", "apps/api/package.json", "apps/web/package.json", "bunfig.toml", ".gitignore", "t3.json", ".vscode/settings.json", ".codex/skills/verify-shop"])
    assert.ok(before.some((problem) => problem.startsWith(`${file}: `)), file);

  run(cwd, "repairSame");
  assert.deepEqual(run(cwd, "sameProblems"), ['apps/web/package.json: Set the script dev to "bun --bun vite dev", as in every project. Other steps may stand beside it, joined with &&.']);

  const read = (file) => readFileSync(join(cwd, file), "utf8");
  const root = JSON.parse(read("package.json"));
  assert.deepEqual(Object.keys(root), ["name", "private", "type", "scripts"]);
  assert.equal(root.scripts.app, "bun .claude/skills/verify-shop/scripts/app.mjs");
  assert.equal(root.scripts.test, "jigo test");
  assert.equal(root.scripts.e2e, "bun run --sequential --no-exit-on-error --workspaces --if-present e2e");
  assert.equal(JSON.parse(read("apps/web/package.json")).scripts["e2e:report"], `${E2E} --video on`);
  assert.match(read("bunfig.toml"), /^env = false\n\n\[install\]\nminimumReleaseAge = 86400\n/);
  assert.deepEqual(read(".gitignore").split("\n").slice(0, 2), ["special", "node_modules"]);
  assert.equal(readlinkSync(join(cwd, ".gemini/skills/verify-shop")), "../../.claude/skills/verify-shop");

  const repaired = read("package.json");
  run(cwd, "repairSame");
  assert.equal(read("package.json"), repaired);
});

test("a script has a standard name or an area, and an app has no .gitignore and no second way to import", (t) => {
  const files = project();
  const web = JSON.parse(files["apps/web/package.json"]);
  const cwd = tree(t, {
    ...files,
    "apps/web/.gitignore": "dist\n",
    "apps/web/package.json": JSON.stringify({ ...web, imports: { "#/*.ts": "./src/*.ts" }, scripts: { ...web.scripts, icons: "bun icons.ts" } }),
  });
  run(cwd, "repairSame");
  const problems = run(cwd, "sameProblems").join("\n");
  assert.match(problems, /^apps\/web\/package\.json: Name the script icons <area>:<verb>/m);
  assert.match(problems, /^apps\/web\/package\.json: Write "#\/\*": "\.\/src\/\*" in imports/m);
  assert.match(problems, /^apps\/web\/\.gitignore: Move what is special/m);
  assert.doesNotMatch(problems, /maps:sync/);
});

test("a stale install is named", (t) => {
  const cwd = tree(t, { ...project(), "bun.lock": '"@mapringg/jigo": ["@mapringg/jigo@4.6.0", ""]' });
  const home = tree(t, { "package.json": '{ "version": "4.5.0" }' });
  for (const name of ["same.ts", "apps.ts", "layout.ts"]) {
    const text = readFileSync(join(import.meta.dirname, "../src", name), "utf8");
    spawnSync("mkdir", ["-p", join(home, "src")]);
    writeFileSync(join(home, "src", name), text);
  }
  const code = `console.log((await (await import(${JSON.stringify(join(home, "src/same.ts"))})).sameProblems())[0]);`;
  const { stdout } = spawnSync("bun", ["-e", code], { cwd, encoding: "utf8" });
  assert.equal(stdout.trim(), "bun.lock: Run bun install. jigo 4.5.0 is installed, and this project uses 4.6.0.");
});
