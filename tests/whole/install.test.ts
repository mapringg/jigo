import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { expect, onTestFinished, test } from "vitest";

import { reservePorts } from "../../tools/launcher/ports.ts";

const jigo = path.join(import.meta.dirname, "../..");
type Diagnostic = {
  readonly filename: string;
  readonly code: string;
  readonly message: string;
};

const tool = `import { readFileSync } from "node:fs";

for (const name of ["a", "b"]) {
  await Bun.write(name, readFileSync(name));
}
console.log(process.env.NAME);
process.exit(1);
`;

test("installed as a package, jigo lets only the root's scripts be tools, finds those that nothing starts and what nobody imports from a package, and keeps components short", () => {
  expect.hasAssertions();
  const project = mkdtempSync(path.join(tmpdir(), "jigo-[demo]-"));
  onTestFinished(() => rmSync(project, { recursive: true }));
  const home = path.join(project, "node_modules/@mapringg/jigo");
  mkdirSync(home, { recursive: true });
  execFileSync(
    "bun",
    [
      "pm",
      "pack",
      "--ignore-scripts",
      "--filename",
      path.join(project, "jigo.tgz"),
    ],
    { cwd: jigo },
  );
  execFileSync("tar", [
    "xzf",
    path.join(project, "jigo.tgz"),
    "-C",
    home,
    "--strip-components=1",
  ]);
  symlinkSync(path.join(jigo, "node_modules"), path.join(home, "node_modules"));
  const scripts = ["scripts/a.mjs", "scripts/deep/b.ts"];
  const others = ["apps/api/scripts/c.ts", "apps/api/src/scripts/d.ts"];
  const long = "apps/mobile/src/components/ui/long.tsx";
  for (const [name, text] of [
    [
      "package.json",
      '{ "name": "root", "private": true, "type": "module", "workspaces": ["apps/*", "packages/*"], "scripts": { "a": "bun scripts/a.mjs && bun apps/site/src/server.ts" } }',
    ],
    [
      "apps/site/package.json",
      '{ "name": "site", "type": "module", "dependencies": { "kit": "workspace:*" } }',
    ],
    [
      "apps/site/src/server.ts",
      'import { used } from "kit/text";\n\nused();\n',
    ],
    [
      "packages/kit/package.json",
      '{ "name": "kit", "type": "module", "exports": { "./*": "./src/*.ts" } }',
    ],
    [
      "packages/kit/src/text.ts",
      "export const used = () => 1;\nexport const unused = () => 2;\n",
    ],
    [".gitignore", "node_modules\n*.tgz\n"],
    ...[...scripts, ...others].map((file) => [file, tool] as const),
    [long, "export {};\n".repeat(201)],
  ] as const) {
    mkdirSync(path.dirname(path.join(project, name)), { recursive: true });
    writeFileSync(path.join(project, name), text);
  }
  execFileSync("git", ["init", "-q"], { cwd: project });

  const lint = [
    "--config",
    path.join(home, "config/oxlint.config.ts"),
    "--no-inline-config",
    "-f",
    "json",
  ];
  const { stdout } = spawnSync("bun", ["lint", "--no-script", ...lint], {
    cwd: project,
    encoding: "utf8",
  });
  const { diagnostics }: { diagnostics: Diagnostic[] } = JSON.parse(stdout);
  const inFile = (file: string) =>
    diagnostics.filter(({ filename }) => filename === file);
  const rules =
    /no-console|no-sync|no-process-env|no-process-exit|no-await-in-loop/u;
  const seen = (file: string) =>
    new Set(inFile(file).flatMap(({ code }) => rules.exec(code) ?? [])).size;
  expect([...scripts, ...others].map((file) => seen(file))).toStrictEqual([
    0, 0, 5, 5,
  ]);
  expect(
    inFile(long)
      .map(({ message }) => message)
      .join("\n"),
  ).toMatch(/too many lines \(201\)/u);

  const checked = spawnSync("bun", [path.join(home, "src/cli.ts"), "check"], {
    cwd: project,
    encoding: "utf8",
  });
  const output = `${checked.stdout}${checked.stderr}`;
  expect(output).toMatch(/^Unused files[^]*^apps\/api\/scripts\/c\.ts +$/mu);
  expect(output).toMatch(/^Unused files[^]*^scripts\/deep\/b\.ts +$/mu);
  expect(output).not.toMatch(/^scripts\/a\.mjs +$/mu);
  expect(output).toMatch(/^unused +packages\/kit\/src\/text\.ts/mu);
  expect(output).not.toMatch(/^used +packages/mu);
});

test("the check runs astro check in every website, and asks for it when it is not installed", () => {
  expect.hasAssertions();
  const project = mkdtempSync(path.join(tmpdir(), "jigo-"));
  onTestFinished(() => rmSync(project, { recursive: true }));
  const write = (name: string, text: string, mode = 0o644) => {
    mkdirSync(path.dirname(path.join(project, name)), { recursive: true });
    writeFileSync(path.join(project, name), text, { mode });
  };
  const check = () => {
    const { status, stderr } = spawnSync(
      "bun",
      [path.join(jigo, "src/cli.ts"), "check"],
      { cwd: project, encoding: "utf8" },
    );
    expect(status).toBe(1);
    return stderr;
  };
  write(
    "package.json",
    '{ "name": "root", "private": true, "workspaces": ["apps/*"] }',
  );
  write(
    "apps/docs/package.json",
    '{ "name": "docs", "scripts": { "astro": "true" }, "dependencies": { "astro": "7.0.0" }, "devDependencies": { "@astrojs/check": "0.9.12", "typescript": "6.0.3" } }',
  );
  write(
    "node_modules/.bin/astro",
    "#!/usr/bin/env bun\nconsole.log(process.argv[2], process.cwd());\nprocess.exit(1);\n",
    0o755,
  );
  execFileSync("git", ["init", "-q"], { cwd: project });

  for (const name of ["@astrojs/check", "typescript"]) {
    const without = check();
    expect(without).toMatch(
      /^apps\/docs\/package\.json: Install @astrojs\/check and typescript\./mu,
    );
    expect(without).not.toMatch(/Types in/u);
    write(
      `node_modules/${name}/package.json`,
      `{ "name": "${name}", "main": "index.js" }`,
    );
    write(`node_modules/${name}/index.js`, "");
  }
  const withIt = check();
  expect(withIt).toMatch(
    /^Types in apps\/docs failed:\ncheck .*\/apps\/docs$/mu,
  );
  expect(withIt).not.toMatch(/Install @astrojs/u);
  expect(withIt).not.toMatch(
    /^(?:@astrojs\/check|typescript) .*package\.json/mu,
  );
});

test("a test that runs on Node can start, show and stop the app with the installed jigo", async () => {
  expect.hasAssertions();
  const { port } = await reservePorts({ port: 23_950 });
  const project = mkdtempSync(path.join(tmpdir(), "jigo-node-"));
  onTestFinished(() => rmSync(project, { recursive: true }));
  const home = path.join(project, "node_modules/@mapringg/jigo");
  mkdirSync(home, { recursive: true });
  execFileSync(
    "bun",
    ["pm", "pack", "--filename", path.join(project, "jigo.tgz")],
    { cwd: jigo },
  );
  execFileSync("tar", [
    "xzf",
    path.join(project, "jigo.tgz"),
    "-C",
    home,
    "--strip-components=1",
  ]);
  for (const name of ["e2e", "@e2e-dev"]) {
    symlinkSync(
      path.join(jigo, "node_modules", name),
      path.join(project, "node_modules", name),
    );
  }
  mkdirSync(path.join(project, ".claude/skills/verify-shop/scripts"), {
    recursive: true,
  });
  const files = {
    "package.json": '{ "name": "shop", "type": "module" }',
    "server.mjs": `import { createServer } from "node:http";
createServer((_, response) => response.end("ok")).listen(Number(process.env.PORT), "127.0.0.1");
`,
    ".claude/skills/verify-shop/scripts/app.ts": `import { runApp } from "@mapringg/jigo/e2e/app";
await runApp({
  root: process.cwd(),
  ports: { api: 23900 },
  apps: { api: ["api"] },
  services: { api: ({ ports }) => ({ cwd: ".", command: [process.execPath, "server.mjs"], env: { PORT: ports.api } }) },
});
`,
    "node.test.mjs": `import { execFileSync } from "node:child_process";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { test } from "@mapringg/jigo/e2e/browser";
import { e2eConfig } from "@mapringg/jigo/e2e/config";
import "@mapringg/jigo/e2e/launcher";
import "@mapringg/jigo/e2e/app";
import "@mapringg/jigo/e2e/ports";
const status = () => JSON.parse(execFileSync("bun", [".claude/skills/verify-shop/scripts/app.ts", "status"], { encoding: "utf8" }));
const { services, targets: [{ app }] } = e2eConfig({ engine: {}, up: [], origin: "api", startupTimeout: 20_000 });
const run = services.launcher.start({ signal: AbortSignal.timeout(20_000) });
await run.next();
const { ok, origins } = status();
const { executable, args } = app.command;
const door = spawn(executable, args.map((arg) => arg.replace("{port}", "${port}")), { stdio: "inherit" });
const opened = async () => fetch("http://127.0.0.1:${port}").catch(() => new Promise((again) => setTimeout(() => again(opened()), 100)));
const answer = typeof test === "function" && await (await opened()).text();
door.kill();
await once(door, "close");
await run.next();
console.log(JSON.stringify({ bun: process.versions.bun ?? null, ok, answer, after: status().status }));
`,
  };
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(path.join(project, name), text);
  }
  const env = { ...process.env, XDG_CACHE_HOME: path.join(project, "cache") };
  const { stdout, stderr } = spawnSync("node", ["node.test.mjs"], {
    cwd: project,
    env,
    encoding: "utf8",
    timeout: 40_000,
  });
  expect(stderr).toBe("");
  expect(JSON.parse(stdout)).toStrictEqual({
    bun: null,
    ok: true,
    answer: "ok",
    after: "down",
  });
});
