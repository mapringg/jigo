#!/usr/bin/env node

import { dirname, sep } from "node:path";

const jigo = dirname(dirname(import.meta.dirname));
const install = jigo.includes(`${sep}node_modules${sep}`)
  ? "run pnpm install --frozen-lockfile"
  : `run pnpm install --frozen-lockfile --ignore-scripts in ${jigo}`;

function reason(error) {
  const missing = /^Cannot find (?:package|module) '([^']+)'/.exec(error.message)?.[1];
  if (missing && process.env.JIGO_ACTION_PATH)
    return `jigo's pr action does not install ${missing}, which a repo with apps needs; in .github/workflows/ci.yml, replace that action with a step that runs pnpm exec jigo pr after pnpm install, with GITHUB_TOKEN: \${{ github.token }} in its env.`;
  if (missing) return `the package ${missing} is not installed; ${install}, then run jigo again.`;
  if (/native binding/i.test(error.message))
    return `oxc-parser has no build for this machine; ${install} without leaving out optional packages, then run jigo again.`;
  return error.message;
}

async function problems(root, isPull) {
  const [app, ci, docs, git, guidance, kubernetes, pr, verify] = await Promise.all([
    import("../app-tests.mjs"),
    import("../ci.mjs"),
    import("../docs.mjs"),
    import("../git.mjs"),
    import("../guidance.mjs"),
    import("../kubernetes.mjs"),
    import("../pr.mjs"),
    import("../verify.mjs"),
  ]);
  git.requireRoot(root);
  return [
    ...docs.repositoryDocProblems(root),
    ...ci.ciProblems(root),
    ...kubernetes.kubernetesProblems(root),
    ...verify.verifySkillProblems(root),
    ...app.appTestProblems(root),
    ...(await guidance.guidanceProblems(root)),
    ...(isPull ? await pr.checkEvent(process.env.GITHUB_EVENT_PATH) : []),
  ];
}

const event = process.env.GITHUB_EVENT_NAME;
const isCheck = process.argv.includes("--docs");
if (isCheck || event === "pull_request") {
  try {
    const messages = await problems(process.cwd(), !isCheck);
    for (const message of messages) console.error(message);
    if (messages.length > 0) process.exitCode = 1;
  } catch (error) {
    console.error(`jigo stopped before it checked everything, so it lists no problems: ${reason(error)}`);
    process.exitCode = 2;
  }
} else if (event) console.log(`jigo pr checked nothing: it runs on pull_request events, and this is ${event}.`);
else {
  console.error("jigo pr checked nothing: it runs in CI on a pull request. Run jigo check here.");
  process.exitCode = 2;
}
