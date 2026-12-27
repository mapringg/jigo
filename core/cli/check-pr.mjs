#!/usr/bin/env node

import { dirname, sep } from "node:path";

const jigo = dirname(dirname(import.meta.dirname));
const install = jigo.includes(`${sep}node_modules${sep}`)
  ? "run pnpm install --frozen-lockfile"
  : `run pnpm install --frozen-lockfile --ignore-scripts in ${jigo}`;

function reason(error) {
  const missing = /^Cannot find (?:package|module) '([^']+)'/.exec(error.message)?.[1];
  if (missing) return `the package ${missing} is not installed; ${install}, then run jigo again.`;
  if (/native binding/i.test(error.message))
    return `oxc-parser has no build for this machine; ${install} without leaving out optional packages, then run jigo again.`;
  return error.message;
}

async function problems(root, isPull) {
  const [app, ci, docker, docs, explore, git, guidance, hono, parity, pr, verify] = await Promise.all([
    import("../app-tests.mjs"),
    import("../ci.mjs"),
    import("../dockerfiles.mjs"),
    import("../docs.mjs"),
    import("../explore-packages.mjs"),
    import("../git.mjs"),
    import("../guidance.mjs"),
    import("../hono-pin.mjs"),
    import("../parity.mjs"),
    import("../pr.mjs"),
    import("../verify.mjs"),
  ]);
  git.requireRoot(root);
  const notes = [];
  const found = [
    ...docs.repositoryDocProblems(root),
    ...ci.ciProblems(root),
    ...docker.dockerfileProblems(root),
    ...verify.verifySkillProblems(root),
    ...parity.parityProblems(root, notes),
    ...app.appTestProblems(root),
    ...explore.explorePackageProblems(root),
    ...hono.honoPinProblems(root),
    ...(await guidance.guidanceProblems(root)),
    ...(isPull ? parity.parityEndProblems(root, pr.baseOf(process.env.GITHUB_EVENT_PATH)) : []),
    ...(isPull ? await pr.checkEvent(process.env.GITHUB_EVENT_PATH) : []),
  ];
  for (const note of notes) console.log(`Note: ${note}`);
  return found;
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
