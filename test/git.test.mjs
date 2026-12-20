import { equal, throws } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { HERMETIC_GIT, initRepo } from "./git.mjs";

function hostileGlobal(t) {
  const dir = mkdtempSync(join(tmpdir(), "jigo-git-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const hooks = join(dir, "hooks");
  mkdirSync(hooks);
  writeFileSync(join(hooks, "commit-msg"), "#!/bin/sh\nexit 1\n");
  chmodSync(join(hooks, "commit-msg"), 0o755);
  const config = join(dir, "gitconfig");
  writeFileSync(config, `[core]\n\thooksPath = ${hooks}\n[user]\n\tname = Global\n\temail = global@example.com\n`);
  const repo = join(dir, "repo");
  mkdirSync(repo);
  return { config, repo };
}

const commit = (cwd, env) =>
  execFileSync("git", ["commit", "-q", "--allow-empty", "-m", "Test"], { cwd, env, stdio: "pipe" });

test("the shared helper isolates git from global and system config", () => {
  equal(process.env.GIT_CONFIG_GLOBAL, "/dev/null");
  equal(process.env.GIT_CONFIG_NOSYSTEM, "1");
  equal(process.env.GIT_ATTR_NOSYSTEM, "1");
  equal(process.env.XDG_CONFIG_HOME, "/dev/null");
});

test("a global ignore file hides nothing once the helper's settings apply", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "jigo-git-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const home = join(dir, "home");
  mkdirSync(join(home, "git"), { recursive: true });
  writeFileSync(join(home, "git", "ignore"), "setup.sh\n");
  const repo = join(dir, "repo");
  mkdirSync(repo);
  writeFileSync(join(repo, "setup.sh"), "true\n");
  initRepo(repo);
  const leaky = { ...process.env, XDG_CONFIG_HOME: home };
  const status = (env) => execFileSync("git", ["status", "--porcelain"], { cwd: repo, env, encoding: "utf8" });
  equal(status(leaky), "");
  equal(status({ ...leaky, ...HERMETIC_GIT }), "?? setup.sh\n");
});

test("a global hooksPath rejects commits in a plain repository", (t) => {
  const { config, repo } = hostileGlobal(t);
  const env = { ...process.env, GIT_CONFIG_GLOBAL: config };
  execFileSync("git", ["init", "-q"], { cwd: repo, env });
  throws(() => commit(repo, env));
});

test("a global hooksPath does not affect repositories the helper creates", (t) => {
  const { config, repo } = hostileGlobal(t);
  const env = { ...process.env, GIT_CONFIG_GLOBAL: config };
  initRepo(repo, [], env);
  commit(repo, env);
  equal(execFileSync("git", ["log", "--format=%s"], { cwd: repo, encoding: "utf8" }), "Test\n");
});
