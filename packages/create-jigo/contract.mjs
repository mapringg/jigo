export const EVENTS = ["opened", "synchronize", "reopened", "edited", "ready_for_review", "closed"];
export const CHECK_IF =
  "github.event_name != 'pull_request' || (github.event.pull_request.draft == false && github.event.action != 'closed')";
const DUPLICATES = new Set(["pr-description", "jigo-pr", "standard-pr"]);
const PR_ACTION = /^(?:mapringg\/(?:jigo|standard)|\.)\/\.github\/actions\/(?:check-pr|pr)(?:@|$)/;
const PR_RUN = /(?:^|[\s/])(?:jigo|standard) pr(?:\s|$)/;
const LEAKS_ACTION = /^(?:mapringg\/jigo|\.)\/\.github\/actions\/leaks(?:@|$)/;

const stepsOf = (data) =>
  Object.values(data?.jobs ?? {}).flatMap((job) => (Array.isArray(job?.steps) ? job.steps : []));

export const usesLeaks = (step) => LEAKS_ACTION.test(step?.uses ?? "");
export const runsPr = (step) => PR_ACTION.test(step?.uses ?? "") || PR_RUN.test(step?.run ?? "");

export const duplicatesCheck = (name, data) =>
  DUPLICATES.has(name.replace(/\.ya?ml$/, "")) || (name !== "ci.yml" && stepsOf(data).some(runsPr));

export function eventsOf(on) {
  const types = on?.pull_request?.types;
  return Array.isArray(types) ? types : [types].filter(Boolean);
}

export function skipsDrafts(job) {
  const condition = String(job?.if ?? "").replace(/^\s*\$\{\{([\s\S]*)\}\}\s*$/, "$1");
  return condition.replace(/\s+/g, " ").trim() === CHECK_IF;
}

export function scansLeaks(job) {
  const steps = Array.isArray(job?.steps) ? job.steps : [];
  if (steps.some((step) => String(step?.run ?? "").includes("gitleaks"))) return true;
  const modes = steps.filter(usesLeaks).map((step) => step.with?.mode ?? "sync");
  return modes.includes("sync") || (modes.includes("start") && modes.lastIndexOf("wait") > modes.indexOf("start"));
}

const PR_KEY = /github\.event\.(?:pull_request\.)?number\b/;

export const cancelsRuns = (concurrency) =>
  Boolean(PR_KEY.test(concurrency?.group ?? "") && concurrency["cancel-in-progress"]);

export function blocksPushes(concurrency) {
  if (!concurrency) return false;
  const group = String(concurrency.group ?? concurrency);
  return !PR_KEY.test(group) && !group.includes("github.run_id");
}

export const killsDeploys = (concurrency) =>
  concurrency?.["cancel-in-progress"] === true && !String(concurrency.group).includes("github.run_id");
