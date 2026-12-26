import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, matchesGlob, resolve } from "node:path";

import { git } from "./git.mjs";

const SKIP = new Set([".git", "node_modules"]);
const SIMPLE = /^(?!.*(?:^|\/)\.{0,2}(?:\/|$))(?:[\w.*-]+|[\w./-]+)$/;

function commonGitDir(root) {
  const dotGit = join(root, ".git");
  try {
    const pointer = readFileSync(dotGit, "utf8").match(/^gitdir:\s*(.+)$/m);
    if (!pointer) return dotGit;
    const dir = resolve(root, pointer[1].trim());
    const common = join(dir, "commondir");
    return existsSync(common) ? resolve(dir, readFileSync(common, "utf8").trim()) : dir;
  } catch {
    return dotGit;
  }
}

function ignoreRules(path, dir) {
  if (!existsSync(path)) return [];
  const rules = [];
  for (const raw of readFileSync(path, "utf8").split("\n")) {
    const line = raw.replace(/\s+$/, "");
    if (!line || line.startsWith("#")) continue;
    const negate = line.startsWith("!");
    let pattern = negate ? line.slice(1) : line;
    const dirOnly = pattern.endsWith("/");
    pattern = pattern.replace(/\/$/, "");
    const anchored = pattern.includes("/");
    pattern = pattern.replace(/^\//, "");
    const parts = SIMPLE.test(pattern) ? pattern.toLowerCase().split("*") : [""];
    rules.push({ dir, pattern, start: parts[0], end: parts.at(-1), negate, dirOnly, anchored });
  }
  return rules;
}

function ignored(rules, rel, isDir) {
  let result = false;
  for (const rule of rules) {
    if (rule.dirOnly && !isDir) continue;
    if (rule.dir && !rel.startsWith(`${rule.dir}/`)) continue;
    const local = rule.dir ? rel.slice(rule.dir.length + 1) : rel;
    const target = rule.anchored ? local : local.slice(local.lastIndexOf("/") + 1);
    const name = target.toLowerCase();
    if (!name.startsWith(rule.start) || !name.endsWith(rule.end)) continue;
    if (matchesGlob(target, rule.pattern)) result = !rule.negate;
  }
  return result;
}

function ignoredByGit(root) {
  if (!existsSync(join(root, ".git"))) return new Set();
  try {
    const repo = ["--git-dir=.git", "--work-tree=."];
    const list = ["ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--directory"];
    return new Set(git(root, [...repo, ...list]).split("\0"));
  } catch {
    return new Set();
  }
}

export function statOf(root, file) {
  try {
    return statSync(join(root, file), { throwIfNoEntry: false });
  } catch (error) {
    if (error.code === "ELOOP") return undefined;
    throw error;
  }
}

export function listFiles(root) {
  const files = [];
  const hidden = ignoredByGit(root);
  const walk = (dir, inherited) => {
    const rules = [...inherited, ...ignoreRules(join(root, dir, ".gitignore"), dir)];
    for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
      if (SKIP.has(entry.name)) continue;
      const rel = dir ? `${dir}/${entry.name}` : entry.name;
      if (hidden.has(entry.isDirectory() ? `${rel}/` : rel)) continue;
      if (ignored(rules, rel, entry.isDirectory())) continue;
      if (entry.isDirectory()) walk(rel, rules);
      else if (entry.isFile()) files.push(rel);
    }
  };
  walk("", ignoreRules(join(commonGitDir(root), "info", "exclude"), ""));
  return files.sort();
}
