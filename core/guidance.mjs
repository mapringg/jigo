import { spawnSync } from "node:child_process";

import { RATCHET_VERSION, installRatchet, run } from "./ratchet.mjs";

const DEFAULT_TOKENS = 3000;

function tokenBudget() {
  const value = process.env.JIGO_INSTRUCTION_TOKENS?.trim();
  if (!value) return DEFAULT_TOKENS;
  return /^[1-9]\d*$/.test(value) ? Number(value) : null;
}

async function ratchetBinary() {
  try {
    return await installRatchet();
  } catch (error) {
    if (run("ratchet", ["--version"]) === `ratchet ${RATCHET_VERSION}`) return "ratchet";
    throw error;
  }
}

export async function guidanceProblems(root) {
  const budget = tokenBudget();
  if (budget === null) return ["JIGO_INSTRUCTION_TOKENS: Set a positive whole number of tokens."];
  let bin;
  try {
    bin = await ratchetBinary();
  } catch (error) {
    return [`Ratchet: could not install ${RATCHET_VERSION} to lint the agent instructions (${error.message}).`];
  }
  const result = spawnSync(bin, ["lint", "--json"], { cwd: root, encoding: "utf8" });
  let report;
  try {
    report = JSON.parse(result.stdout);
  } catch {
    return [`Ratchet: ratchet lint failed. ${(result.stderr || result.error?.message || "").trim()}`.trim()];
  }
  const findings = report.diagnostics
    .filter(({ severity }) => severity === "error")
    .map(({ file, line, code, message }) => `${file}:${line}: ${code} ${message}`);
  if (result.status !== 0 && findings.length === 0)
    findings.push(
      `Ratchet: ratchet lint stopped with ${result.signal ?? `exit code ${result.status}`} but named no error. ${result.stderr.trim()}`.trim(),
    );
  const tokens = report.summary.always_loaded_tokens;
  if (tokens > budget)
    findings.push(
      `Agent instructions: ~${tokens} always-loaded tokens exceed the budget of ${budget}. ` +
        "Move enforceable rules to .ratchet/checks.yaml and details to skills or docs.",
    );
  return findings;
}
