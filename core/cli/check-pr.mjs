#!/usr/bin/env node

import { ciProblems } from "../ci.mjs";
import { repositoryDocProblems } from "../docs.mjs";
import { guidanceProblems } from "../guidance.mjs";
import { kubernetesProblems } from "../kubernetes.mjs";
import { checkEvent } from "../pr.mjs";
import { verifySkillProblems } from "../verify.mjs";

if (process.argv.includes("--docs") || process.env.GITHUB_EVENT_NAME === "pull_request") {
  const messages = repositoryDocProblems(process.cwd());
  messages.push(...ciProblems(process.cwd()));
  messages.push(...kubernetesProblems(process.cwd()));
  messages.push(...verifySkillProblems(process.cwd()));
  messages.push(...(await guidanceProblems(process.cwd())));
  if (!process.argv.includes("--docs")) messages.push(...(await checkEvent(process.env.GITHUB_EVENT_PATH)));
  for (const message of messages) console.error(message);
  if (messages.length > 0) process.exitCode = 1;
}
