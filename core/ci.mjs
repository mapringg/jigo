import { readFileSync } from "node:fs";
import { join } from "node:path";

import { parseDocument } from "yaml";

import {
  CHECK_IF,
  EVENTS,
  blocksPushes,
  cancelsRuns,
  duplicatesCheck,
  editTriggers,
  eventsOf,
  killsDeploys,
  reusesChecks,
  scansLeaks,
  skipsDrafts,
  usesRatchet,
} from "../packages/create-jigo/contract.mjs";
import { listFiles } from "./files.mjs";
import { run } from "./ratchet.mjs";

const CI = ".github/workflows/ci.yml";
const WORKFLOW = /^\.github\/workflows\/[^/]+\.ya?ml$/;
const LEFTOVERS = {
  ".githooks/pre-push":
    "Move its checks to .github/check.sh, run that in the Check job, and drop core.hooksPath from the prepare script.",
  ".github/pr-check.sh": "Rename it to .github/check.sh and update the workflows that run it.",
};

function checkProblems(job, ratchet) {
  if (!job) return ["Add a job with the id check and the name Check that runs every check."];
  const found = [];
  if (job.name !== "Check") found.push("Set jobs.check.name to Check, the name branch protection requires.");
  if (!skipsDrafts(job)) found.push(`Skip draft and closed PRs; set jobs.check.if to "${CHECK_IF}".`);
  if (!scansLeaks(job))
    found.push("Scan for leaks in the check job; add a mapringg/jigo/.github/actions/leaks step after the checkout.");
  if (ratchet && !(Array.isArray(job.steps) ? job.steps : []).some(usesRatchet))
    found.push(
      "Lint the agent guidance and check the Ratchet rules in the check job; add a mapringg/jigo/.github/actions/ratchet step after the checkout.",
    );
  return found;
}

function concurrencyProblems({ concurrency, jobs }) {
  const found = [];
  if (!cancelsRuns(concurrency))
    found.push(
      "Cancel superseded runs; set a workflow-level concurrency with cancel-in-progress and a group that uses github.event.pull_request.number, since github.ref changes when a PR merges.",
    );
  if (!jobs?.deploy) return found;
  if (killsDeploys(concurrency))
    found.push("Keep a newer push from killing a deploy; use github.run_id in the workflow-level group for pushes.");
  if (blocksPushes(jobs.check?.concurrency))
    found.push(
      "Keep a run for a merged PR from cancelling the base branch's check and deploy; use github.event.pull_request.number in the jobs.check.concurrency group, since github.ref is the base branch after a merge.",
    );
  if (jobs.deploy.concurrency?.["cancel-in-progress"] !== false)
    found.push("Let a running deploy finish; set jobs.deploy.concurrency with cancel-in-progress: false.");
  return found;
}

function workflowProblems(data, ratchet) {
  const found = [];
  if (data.name !== "CI") found.push("Set the workflow name to CI.");
  const events = eventsOf(data.on);
  const missing = EVENTS.filter((event) => !events.includes(event));
  if (missing.length > 0) found.push(`Add ${missing.join(", ")} to on.pull_request.types.`);
  return [...found, ...checkProblems(data.jobs?.check, ratchet), ...concurrencyProblems(data)];
}

function retiredProblems(data) {
  const found = editTriggers(data.on).map(
    (trigger) =>
      `Remove edited from on.${trigger}.types; changing a PR's title or description must not start CI or cancel a running check. After fixing a title or body, re-run the failed job, which reads the current text.`,
  );
  if (reusesChecks(data))
    found.push(
      "Remove the reuse step and the conditions that read its output; jigo no longer ships that action, since no run starts from a text edit.",
    );
  return found;
}

export function ciProblems(root) {
  const files = listFiles(root);
  const workflows = files.filter((file) => WORKFLOW.test(file));
  if (workflows.length === 0) return [];
  const tracked = run("git", ["ls-files", "--", ".ratchet/"], root);
  const ratchet = tracked === null ? files.some((file) => file.startsWith(".ratchet/")) : tracked !== "";
  const found = [];
  if (!workflows.includes(CI)) found.push(`${CI}: Add the CI workflow; pnpm create jigo writes it.`);
  for (const file of workflows) {
    const doc = parseDocument(readFileSync(join(root, file), "utf8"));
    if (doc.errors.length > 0) {
      found.push(`${file}: Fix the invalid YAML: ${doc.errors[0].message.split("\n")[0]}`);
      continue;
    }
    const data = doc.toJS() ?? {};
    found.push(...retiredProblems(data).map((message) => `${file}: ${message}`));
    if (file === CI) found.push(...workflowProblems(data, ratchet).map((message) => `${file}: ${message}`));
    else if (duplicatesCheck(file.slice(file.lastIndexOf("/") + 1), data))
      found.push(`${file}: Move its steps into the Check job in ${CI} and delete this workflow.`);
  }
  for (const [file, message] of Object.entries(LEFTOVERS)) if (files.includes(file)) found.push(`${file}: ${message}`);
  return found;
}
