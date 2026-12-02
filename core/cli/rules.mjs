#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";

const EXCLUDE = "/.claude/rules/jigo-*.md";
const TARGETS = {
  "linux-x64": "x86_64-unknown-linux-gnu",
  "linux-arm64": "aarch64-unknown-linux-gnu",
  "darwin-arm64": "aarch64-apple-darwin",
  "darwin-x64": "x86_64-apple-darwin",
};
const jigo = dirname(dirname(import.meta.dirname));
const source = join(jigo, ".claude", "rules");
const release = JSON.parse(readFileSync(join(jigo, "ratchet", "release.json"), "utf8"));

function run(file, args, cwd) {
  try {
    return execFileSync(file, args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

function warn(message) {
  console.warn(`jigo rules: ${message}`);
}

function hasChecks(root) {
  try {
    const { scripts = {} } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
    return Boolean(scripts.lint && scripts.test);
  } catch {
    return false;
  }
}

function copyRules(root) {
  const rules = join(root, ".claude", "rules");
  mkdirSync(rules, { recursive: true });
  for (const old of ["standard-workflow.md", "standard-checks.md"]) rmSync(join(rules, old), { force: true });
  copyFileSync(join(source, "workflow.md"), join(rules, "jigo-workflow.md"));
  const checks = join(rules, "jigo-checks.md");
  if (hasChecks(root)) copyFileSync(join(source, "checks.md"), checks);
  else rmSync(checks, { force: true });
  const common = run("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], root);
  if (!common) return;
  const path = join(common, "info", "exclude");
  const text = existsSync(path) ? readFileSync(path, "utf8") : "";
  if (text.split("\n").includes(EXCLUDE)) return;
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, `${text && !text.endsWith("\n") ? "\n" : ""}${EXCLUDE}\n`);
}

async function installRatchet() {
  const target = TARGETS[`${process.platform}-${process.arch}`];
  if (!target) return warn(`no Ratchet build for ${process.platform}-${process.arch}; agent guardrails stay off.`);
  const cache = process.env.XDG_CACHE_HOME || join(homedir(), ".cache");
  const dir = join(cache, "mapringg-jigo", `ratchet-${release.version}`);
  const bin = join(dir, "ratchet");
  if (run(bin, ["--version"]) === `ratchet ${release.version}`) return;
  const url = release.url.replaceAll("{version}", release.version).replaceAll("{target}", target);
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`download failed with HTTP ${response.status}`);
  const archive = Buffer.from(await response.arrayBuffer());
  if (createHash("sha256").update(archive).digest("hex") !== release.sha256[target])
    throw new Error(`checksum mismatch for ${url}`);
  const work = mkdtempSync(join(tmpdir(), "jigo-ratchet-"));
  try {
    writeFileSync(join(work, "ratchet.tar.gz"), archive);
    execFileSync("tar", ["-xzf", "ratchet.tar.gz"], { cwd: work, stdio: "ignore" });
    mkdirSync(dir, { recursive: true });
    const next = join(dir, `ratchet.${process.pid}`);
    copyFileSync(join(work, `ratchet-v${release.version}-${target}`, "ratchet"), next);
    chmodSync(next, 0o755);
    if (run(next, ["--version"]) !== `ratchet ${release.version}`)
      throw new Error("the downloaded binary does not run");
    renameSync(next, bin);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

const root = run("git", ["rev-parse", "--show-toplevel"], process.cwd());
if (root && !process.env.CI) {
  try {
    if (realpathSync(root) !== realpathSync(jigo)) copyRules(root);
  } catch (error) {
    warn(`could not copy the agent guardrails: ${error.message}`);
  }
  try {
    await installRatchet();
  } catch (error) {
    warn(`could not install Ratchet ${release.version} (${error.message}); agent guardrails stay off.`);
  }
}
