export const EVENTS = ["opened", "synchronize", "reopened", "ready_for_review", "closed"];
export const CHECK_IF =
  "github.event_name != 'pull_request' || (github.event.pull_request.draft == false && github.event.action != 'closed')";
const DUPLICATES = new Set(["pr-description", "jigo-pr", "standard-pr"]);
const PR_ACTION = /^(?:mapringg\/(?:jigo|standard)|\.)\/\.github\/actions\/(?:check-pr|pr)(?:@|$)/;
const PR_RUN = /(?:^|[\s/])(?:jigo|standard)(?:@[\w.-]+)? pr(?:\s|$)/;
const LEAKS_ACTION = /^(?:mapringg\/jigo|\.)\/\.github\/actions\/leaks(?:@|$)/;
const RATCHET_ACTION = /^(?:mapringg\/jigo|\.)\/\.github\/actions\/ratchet(?:@|$)/;
const REUSE_ACTION = /^(?:mapringg\/jigo|\.)\/\.github\/actions\/reuse(?:@|$)/;

const stepsOf = (data) =>
  Object.values(data?.jobs ?? {}).flatMap((job) => (Array.isArray(job?.steps) ? job.steps : []));

export const usesLeaks = (step) => LEAKS_ACTION.test(step?.uses ?? "");
export const usesRatchet = (step) => RATCHET_ACTION.test(step?.uses ?? "");
export const usesReuse = (step) => REUSE_ACTION.test(step?.uses ?? "");
export const usesPr = (step) => PR_ACTION.test(step?.uses ?? "");
export const runsPr = (step) => usesPr(step) || PR_RUN.test(step?.run ?? "");

export const duplicatesCheck = (name, data) =>
  DUPLICATES.has(name.replace(/\.ya?ml$/, "")) || (name !== "ci.yml" && stepsOf(data).some(runsPr));

export const reusesChecks = (data) => stepsOf(data).some(usesReuse);

export function eventsOf(on, trigger = "pull_request") {
  const types = on?.[trigger]?.types;
  return Array.isArray(types) ? types : [types].filter(Boolean);
}

export const editTriggers = (on) =>
  ["pull_request", "pull_request_target"].filter((trigger) => eventsOf(on, trigger).includes("edited"));

export const expression = (condition) => String(condition ?? "").replace(/^\s*\$\{\{([\s\S]*)\}\}\s*$/, "$1");

export function skipsDrafts(job) {
  return expression(job?.if).replace(/\s+/g, " ").trim() === CHECK_IF;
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
