#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const FALLBACK = ["main", "master", "develop"];
const VALUED = new Set(["-o", "--push-option", "--repo", "--receive-pack", "--exec"]);
const HARMLESS = new Set(["--tags", "--dry-run", "-n", "--delete", "-d"]);

function git(cwd, args) {
  try {
    return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return "";
  }
}

function bareDir(words, cwd) {
  let at = 1;
  let dir = cwd;
  while (at < words.length && words[at] !== "push") {
    if (words[at] === "-C") dir = resolve(dir, words[++at] ?? "");
    else if (words[at] === "-c") at += 1;
    else if (!words[at].startsWith("-")) return null;
    at += 1;
  }
  if (words[at] !== "push") return null;
  const positional = [];
  for (let i = at + 1; i < words.length; i += 1) {
    if (HARMLESS.has(words[i])) return null;
    if (VALUED.has(words[i])) i += 1;
    else if (!words[i].startsWith("-")) positional.push(words[i]);
  }
  if (positional.length <= 1 || (positional.length === 2 && ["HEAD", "@"].includes(positional[1]))) return dir;
  return null;
}

function defaultBranches(dir) {
  const head = git(dir, ["symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD"]);
  return head.startsWith("origin/") ? [head.slice("origin/".length)] : FALLBACK;
}

const payload = JSON.parse(readFileSync(0, "utf8"));
const command = payload.tool_input?.command;
if (typeof command === "string" && typeof payload.cwd === "string") {
  for (const part of command.split(/&&|\|\||[;|\n]/)) {
    const words = part.trim().split(/\s+/);
    if (words[0] !== "git") continue;
    const dir = bareDir(words, payload.cwd);
    if (!dir) continue;
    const branch = git(dir, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
    if (!branch || !defaultBranches(dir).includes(branch)) continue;
    const reason = [
      `ratchet: blocked \`${part.trim()}\``,
      `  rule   no-push-default-branch — standard-ratchet "Every change reaches ${branch} through a pull request."`,
      `  why    You are on ${branch}, so this push updates ${branch}. Move the work to your own branch and push that.`,
      "  wrong? tell the user; they decide.",
    ].join("\n");
    const output = { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason };
    console.log(JSON.stringify({ hookSpecificOutput: output }));
    break;
  }
}
