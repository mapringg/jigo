#!/usr/bin/env node

import { appTestProblems } from "../app-tests.mjs";
import { ciProblems } from "../ci.mjs";
import { repositoryDocProblems } from "../docs.mjs";
import { guidanceProblems } from "../guidance.mjs";
import { checkEvent } from "../pr.mjs";
import { verifySkillProblems } from "../verify.mjs";

function testProblems(root) {
  try {
    return appTestProblems(root);
  } catch (error) {
    if (error.code !== "MODULE_NOT_FOUND") throw error;
    return [
      ".github/workflows/ci.yml: Run pnpm exec jigo pr after pnpm install instead of jigo's pr action, which cannot read the apps' tests.",
    ];
  }
}

if (process.argv.includes("--docs") || process.env.GITHUB_EVENT_NAME === "pull_request") {
  const messages = repositoryDocProblems(process.cwd());
  messages.push(...ciProblems(process.cwd()));
  messages.push(...verifySkillProblems(process.cwd()));
  messages.push(...testProblems(process.cwd()));
  messages.push(...(await guidanceProblems(process.cwd())));
  if (!process.argv.includes("--docs")) messages.push(...(await checkEvent(process.env.GITHUB_EVENT_PATH)));
  for (const message of messages) console.error(message);
  if (messages.length > 0) process.exitCode = 1;
}
