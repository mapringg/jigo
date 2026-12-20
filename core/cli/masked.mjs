#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

function tryCommand(bin, command, cwd) {
  let text;
  try {
    text = execFileSync(bin, ["try", "--json", command], {
      cwd: cwd || undefined,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
  } catch (error) {
    text = error.stdout;
  }
  try {
    return JSON.parse(text).freshness ?? [];
  } catch {
    return [];
  }
}

const [bin] = process.argv.slice(2);
const payload = JSON.parse(readFileSync(0, "utf8"));
const command = payload.tool_input?.command;
if (bin && typeof command === "string" && command.includes("|")) {
  const masked = tryCommand(bin, command, payload.cwd).filter((run) => run.piped);
  if (masked.length > 0) {
    const families = [...new Set(masked.map((run) => `\`${run.family}\``))].join(", ");
    const reason = [
      `ratchet: blocked \`${command.trim()}\``,
      `  rule   ${[...new Set(masked.map((run) => run.rule_id))].join(", ")} — jigo ratchet "Judge each check by its exit status."`,
      `  why    A pipe hides the exit status of ${families}, so the run proves nothing. Run it on its own, or start the line with \`set -o pipefail;\`.`,
      "  wrong? tell the user; they decide.",
    ].join("\n");
    const output = { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason };
    console.log(JSON.stringify({ hookSpecificOutput: output }));
  }
}
