import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";

const jigo = join(import.meta.dirname, "..");
const tool = `import { readFileSync } from "node:fs";

for (const name of ["a", "b"]) {
  await Bun.write(name, readFileSync(name));
}
console.log(process.env.NAME);
process.exit(1);
`;

test("installed as a package, jigo lets only the root's scripts be tools, finds those that nothing starts, and keeps components short", (t) => {
  const project = mkdtempSync(join(tmpdir(), "jigo-[demo]-"));
  t.after(() => rmSync(project, { recursive: true }));
  const home = join(project, "node_modules/@mapringg/jigo");
  mkdirSync(home, { recursive: true });
  execFileSync("bun", ["pm", "pack", "--ignore-scripts", "--filename", join(project, "jigo.tgz")], { cwd: jigo });
  execFileSync("tar", ["xzf", join(project, "jigo.tgz"), "-C", home, "--strip-components=1"]);
  symlinkSync(join(jigo, "node_modules"), join(home, "node_modules"));
  const scripts = ["scripts/a.mjs", "scripts/deep/b.ts"];
  const others = ["apps/api/scripts/c.ts", "apps/api/src/scripts/d.ts"];
  const long = "apps/mobile/src/components/ui/long.tsx";
  for (const [name, text] of [
    ["package.json", '{ "name": "root", "private": true, "type": "module", "scripts": { "a": "bun scripts/a.mjs" } }'],
    [".gitignore", "node_modules\n*.tgz\n"],
    ...[...scripts, ...others].map((name) => [name, tool]),
    [long, "export {};\n".repeat(201)],
  ]) {
    mkdirSync(dirname(join(project, name)), { recursive: true });
    writeFileSync(join(project, name), text);
  }
  execFileSync("git", ["init", "-q"], { cwd: project });

  const lint = ["--config", join(home, "oxlint.config.ts"), "--no-inline-config", "-f", "json"];
  const { stdout } = spawnSync("bun", ["lint", "--no-script", ...lint], { cwd: project, encoding: "utf8" });
  const found = Object.groupBy(JSON.parse(stdout).diagnostics, ({ filename }) => filename);
  const rules = /no-console|no-sync|no-process-env|no-process-exit|no-await-in-loop/;
  const seen = (name) => new Set((found[name] ?? []).map(({ code }) => code.match(rules)?.[0]).filter(Boolean)).size;
  assert.deepEqual([...scripts, ...others].map(seen), [0, 0, 5, 5]);
  assert.ok(found[long].some(({ message }) => message.includes("too many lines (201)")));

  const checked = spawnSync("bun", [join(home, "src/cli.ts"), "check"], { cwd: project, encoding: "utf8" });
  const output = `${checked.stdout}${checked.stderr}`;
  assert.match(output, /^Unused files[^]*^apps\/api\/scripts\/c\.ts +$/m);
  assert.match(output, /^Unused files[^]*^scripts\/deep\/b\.ts +$/m);
  assert.doesNotMatch(output, /^scripts\/a\.mjs +$/m);
});

test("the check runs astro check in every website, and asks for it when it is not installed", (t) => {
  const project = mkdtempSync(join(tmpdir(), "jigo-"));
  t.after(() => rmSync(project, { recursive: true }));
  const write = (name, text, mode = 0o644) => {
    mkdirSync(dirname(join(project, name)), { recursive: true });
    writeFileSync(join(project, name), text, { mode });
  };
  const check = () => {
    const { status, stderr } = spawnSync("bun", [join(jigo, "src/cli.ts"), "check"], { cwd: project, encoding: "utf8" });
    assert.equal(status, 1);
    return stderr;
  };
  write("package.json", '{ "name": "root", "private": true, "workspaces": ["apps/*"] }');
  write("apps/docs/package.json", '{ "name": "docs", "scripts": { "astro": "true" }, "dependencies": { "astro": "7.0.0" }, "devDependencies": { "@astrojs/check": "0.9.12", "typescript": "6.0.3" } }');
  write("node_modules/.bin/astro", "#!/usr/bin/env bun\nconsole.log(process.argv[2], process.cwd());\nprocess.exit(1);\n", 0o755);
  execFileSync("git", ["init", "-q"], { cwd: project });

  for (const name of ["@astrojs/check", "typescript"]) {
    const without = check();
    assert.match(without, /^apps\/docs\/package\.json: Install @astrojs\/check and typescript\./m);
    assert.doesNotMatch(without, /Types in/);
    write(`node_modules/${name}/package.json`, `{ "name": "${name}", "main": "index.js" }`);
    write(`node_modules/${name}/index.js`, "");
  }
  const withIt = check();
  assert.match(withIt, /^Types in apps\/docs failed:\ncheck .*\/apps\/docs$/m);
  assert.doesNotMatch(withIt, /Install @astrojs/);
  assert.doesNotMatch(withIt, /^(@astrojs\/check|typescript) .*package\.json/m);
});
