import { deepEqual, notDeepEqual } from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { ownerRules } from "../typescript/plugin/owners.mjs";
import { initRepo } from "./git.mjs";

const PACKAGE = join(import.meta.dirname, "..");
const OXLINT = join(PACKAGE, "node_modules/.bin/oxlint");

const FRAMEWORK = { api: "hono", web: "next", liff: "vite", mobile: "expo", marketing: "astro" };

function scaffold(files) {
  const apps = new Set(
    Object.keys(files)
      .filter((path) => path.startsWith("apps/"))
      .map((path) => path.split("/")[1]),
  );
  const extra = {};
  for (const app of apps) {
    if (FRAMEWORK[app])
      extra[`apps/${app}/package.json`] = JSON.stringify({
        dependencies: { [FRAMEWORK[app]]: "1.0.0", ...(FRAMEWORK[app] === "vite" ? { react: "19.0.0" } : {}) },
      });
  }
  return extra;
}

const LAYERS = ["typescript", "react", "next", "expo", "astro", "hono"];

function writeRepo(root, files, layers = LAYERS) {
  mkdirSync(root, { recursive: true });
  initRepo(root);
  const modules = join(PACKAGE, "node_modules");
  const localModules = join(root, "node_modules");
  if (Object.keys(files).some((file) => file.startsWith("node_modules/@mapringg/"))) {
    mkdirSync(localModules);
    for (const name of readdirSync(modules)) {
      if (name !== "@mapringg") symlinkSync(join(modules, name), join(localModules, name));
    }
  } else {
    symlinkSync(modules, localModules);
  }
  writeFileSync(join(root, ".gitignore"), "node_modules\n");
  writeFileSync(
    join(root, ".oxlintrc.json"),
    JSON.stringify({
      extends: layers.map((layer) => join(PACKAGE, layer, "oxlint.json")),
    }),
  );
  for (const [path, text] of Object.entries({ ...scaffold(files), ...files })) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    if (typeof text === "object") symlinkSync(text.link, join(root, path));
    else writeFileSync(join(root, path), text);
  }
}

function diagnostics(stdout, stderr) {
  const parsed = JSON.parse(stdout || "{}");
  if (!parsed.diagnostics) throw new Error(stderr || stdout);
  return parsed.diagnostics.map((item) => ({
    file: item.filename,
    rule: item.code,
    message: item.message.replace(/, because [^]*$/, "."),
    full: item.message,
    help: item.help,
  }));
}

function workspace(t) {
  const cwd = mkdtempSync(join(tmpdir(), "jigo-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  return cwd;
}

function run(cwd) {
  const { stdout, stderr } = spawnSync(OXLINT, ["-f", "json"], { cwd, encoding: "utf8", maxBuffer: Infinity });
  return diagnostics(stdout, stderr);
}

export function lint(t, files, layers) {
  const cwd = workspace(t);
  writeRepo(cwd, files, layers);
  return run(cwd);
}

export function lintEachUntyped(t, repos) {
  const cwd = workspace(t);
  for (const [index, files] of repos.entries()) writeRepo(join(cwd, String(index)), files);
  const found = run(cwd).map((item) => {
    const [, index, file] = /^(\d+)\/([^]*)$/.exec(item.file);
    return { ...item, index: Number(index), file };
  });
  return repos.map((_, at) => found.filter(({ index }) => index === at).map(({ index: _index, ...item }) => item));
}

const OWNERS = new Set(LAYERS.flatMap((layer) => Object.keys(ownerRules(layer)).map((name) => `jigo(${name})`)));

export function only(diagnostics, rule) {
  return diagnostics.filter((item) => (rule === "owners" ? OWNERS.has(item.rule) : item.rule === `jigo(${rule})`));
}

export function filesWith(diagnostics, rule) {
  return [...new Set(only(diagnostics, rule).map((item) => item.file))].sort();
}

export function crashes(diagnostics) {
  return diagnostics.filter((item) => item.message.startsWith("Error running JS plugin"));
}

export function ruleFiles(result, rule) {
  deepEqual(crashes(result), []);
  return only(result, rule)
    .map((item) => item.file)
    .sort();
}

export function checkExamples(rule, bad, good) {
  const found = only(bad, rule);
  notDeepEqual(found, [], `${rule}: the bad example passes`);
  deepEqual(
    found.filter((item) => !item.full.includes(", because ")).map((item) => item.full),
    [],
    `${rule}: say why in every message`,
  );
  deepEqual(only(good, rule), [], `${rule}: the good example fails`);
}

export const examples = (t, rule, { bad, good }) => checkExamples(rule, ...lintEachUntyped(t, [bad, good]));
