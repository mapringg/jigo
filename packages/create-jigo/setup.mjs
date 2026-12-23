import { existsSync, readdirSync, renameSync, unlinkSync } from "node:fs";
import { join } from "node:path";

import { Document, isMap, isSeq, parseDocument } from "yaml";

import {
  CHECK_IF,
  EVENTS,
  blocksPushes,
  cancelsRuns,
  duplicatesCheck,
  eventsOf,
  expression,
  killsDeploys,
  runsPr,
  scansLeaks,
  skipsDrafts,
  usesLeaks,
  usesPr,
  usesRatchet,
  usesReuse,
} from "./contract.mjs";
import { read, write, YAML } from "./files.mjs";
import { releaseSha, releaseTag } from "./release.mjs";
import { configureTypescript, PACKAGE } from "./typescript.mjs";

const GROUP = "mapringg-jigo";
const AUTOMERGE = ["jigo-updates.yml", "standard-updates.yml"];
const ACTIONS = "mapringg/jigo/.github/actions";
const ACTION_REF =
  /(uses:[ \t]*)["']?mapringg\/(jigo|standard)\/\.github\/actions\/(setup|leaks|ratchet)@([\w./-]+)["']?(?:[ \t]+#[^\n]*)?(?=\r?\n|$)/g;
const NPX_REF = /(npx --yes @mapringg\/jigo@)[\w.-]+(?= pr\b)/g;
const SETUP_NODE = "actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0";
const INSTALL = /^(?:pnpm (?:install|i)|npm ci)\b/m;
const CHECKOUT = "actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1";
const LEAKS =
  "git archive HEAD | docker run --rm -i --entrypoint sh ghcr.io/gitleaks/gitleaks:v8.30.1 -c 'mkdir /tmp/repo && tar -x -C /tmp/repo && gitleaks dir /tmp/repo --no-banner --redact'";
const WORKSPACE_LEAKS =
  'docker run --rm -v "$PWD:/repo" ghcr.io/gitleaks/gitleaks:v8.30.1 dir /repo --no-banner --redact';
const IGNORE = ".DS_Store\nnode_modules/\n*.local.toml\n";
const RUN_KEY =
  "${{ github.event.pull_request.number && format('pr-{0}', github.event.pull_request.number) || github.ref }}";
const CONCURRENCY = { group: `ci-${RUN_KEY}`, "cancel-in-progress": true };
const DEPLOY_CONCURRENCY = {
  group:
    "${{ github.event.pull_request.number && format('ci-pr-{0}', github.event.pull_request.number) || format('ci-run-{0}', github.run_id) }}",
  "cancel-in-progress": true,
};
const CHECK_SCRIPT = /\bpnpm\s+(?:run\s+)?lint\b|\.github\/(?:pr-)?check\.sh|\.githooks\/pre-push/;
const DRAFT_TERMS =
  /github\.event_name\s*!=\s*'pull_request'|!?github\.event\.pull_request\.draft(?:\s*==\s*false|\s*!=\s*true)?|github\.event\.action\s*!=\s*'closed'|\$\{\{|\}\}|&&|\|\||[()\s]/g;
const PLUMBING =
  /^(?:actions\/checkout|actions\/setup-node|pnpm\/action-setup|jdx\/mise-action)@|^(?:pnpm install|npm ci)\b[^\n;&|]*$|^test -s AGENTS\.md$/;
const SKILLS =
  /@mapringg\/(?:standard|jigo)\/\.claude\/skills\/(?:pr|capture|test-audit|review-(?:standard|jigo)|upgrade-(?:standard|jigo))\/SKILL\.md|github\.com\/mapringg\/(?:standard|jigo)\/blob\/[^/]+\/\.claude\/skills\/(?:pr|capture)\/SKILL\.md/;
const DEPENDABOT_MIGRATIONS = [
  ["mapringg-standard", GROUP],
  ["mapringg/standard*", "mapringg/jigo*"],
  ["@mapringg/standard", PACKAGE],
];

function agents(root, installed) {
  const path = join(root, "AGENTS.md");
  const skillsRoot = installed
    ? `node_modules/${PACKAGE}/.claude/skills`
    : "https://github.com/mapringg/jigo/blob/main/.claude/skills";
  const original = read(path) ?? "# AGENTS.md\n";
  const shared = original.split("\n").filter((line) => SKILLS.test(line));
  if (
    shared.length === 2 &&
    ["pr", "capture"].every((skill) =>
      shared.some((line) => line.includes(`[${skill}](${skillsRoot}/${skill}/SKILL.md)`)),
    )
  )
    return;
  const lines = original
    .trimEnd()
    .split("\n")
    .filter((line) => !(/^\s*[-*] /.test(line) && SKILLS.test(line)));
  const links = [
    `- Use the [pr](${skillsRoot}/pr/SKILL.md) skill when writing a pull request.`,
    `- Use the [capture](${skillsRoot}/capture/SKILL.md) skill when preparing pull request evidence.`,
  ];
  const sources = lines.indexOf("## Sources");
  if (sources === -1) {
    lines.push("", "## Sources", "", ...links);
  } else {
    let start = sources + 1;
    while (lines[start] === "") start += 1;
    lines.splice(sources + 1, start - sources - 1, "", ...links);
    if (lines[sources + 4]?.startsWith("#")) lines.splice(sources + 4, 0, "");
  }
  write(path, `${lines.join("\n").trimEnd()}\n`);
}

function workflowFiles(root) {
  const dir = join(root, ".github", "workflows");
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((name) => /\.ya?ml$/.test(name))
    .map((name) => {
      const path = join(dir, name);
      const doc = parseDocument(read(path));
      if (doc.errors.length > 0) throw new Error(`Fix invalid workflow YAML in ${name} before adopting jigo.`);
      return { path, name, doc, data: doc.toJS() ?? {} };
    });
}

function hasPr(on) {
  if (typeof on === "string") return on === "pull_request";
  if (Array.isArray(on)) return on.includes("pull_request");
  return Boolean(on && Object.hasOwn(on, "pull_request"));
}

const release = (name) => `${ACTIONS}/${name}@${releaseSha()} # ${releaseTag()}`;

function repin(root) {
  const actions = join(root, ".github", "actions");
  const local = existsSync(actions)
    ? readdirSync(actions).flatMap((name) => ["action.yml", "action.yaml"].map((file) => join(actions, name, file)))
    : [];
  for (const path of [...workflowFiles(root).map((workflow) => workflow.path), ...local.filter(existsSync)]) {
    const text = read(path).replaceAll(ACTION_REF, (whole, uses, owner, name, ref) => {
      const current = owner === "jigo" && (ref === releaseTag() || ref === releaseSha());
      return current ? whole : `${uses}${release(name)}`;
    });
    write(path, text.replaceAll(NPX_REF, `$1${releaseTag().slice(1)}`));
  }
}

function renameScript(root) {
  const from = join(root, ".github", "pr-check.sh");
  const to = join(root, ".github", "check.sh");
  if (!existsSync(from) || existsSync(to)) return;
  renameSync(from, to);
  const paths = [...workflowFiles(root).map(({ path }) => path), join(root, "package.json"), join(root, "AGENTS.md")];
  for (const path of paths.filter(existsSync))
    write(path, read(path).replaceAll(".github/pr-check.sh", ".github/check.sh"));
}

function put(doc, path, value, before) {
  const map = doc.getIn(path.slice(0, -1), true) ?? doc.contents;
  const key = path.at(-1);
  if (map.has(key)) {
    doc.setIn(path, doc.createNode(value));
    return;
  }
  const at = before ? map.items.findIndex((item) => item.key.value === before) : 0;
  const pair = doc.createPair(key, value);
  if (before) pair.key.spaceBefore = map.items[at].key.spaceBefore;
  map.items.splice(at, 0, pair);
}

function enableEvents(doc, data) {
  const on = doc.get("on", true);
  if (!isMap(on)) {
    const values = isSeq(on) ? on.items.map((item) => item.value) : on?.value ? [on.value] : [];
    put(doc, ["on"], Object.fromEntries(values.map((event) => [event, null])));
  }
  const path = ["on", "pull_request"];
  if (!isMap(doc.getIn(path, true))) doc.setIn(path, doc.createNode({}));
  const events = eventsOf(data.on);
  const wanted = [...new Set([...events.filter((event) => event !== "edited"), ...EVENTS])];
  if (wanted.length === events.length && wanted.every((event) => events.includes(event))) return;
  const types = doc.getIn([...path, "types"], true);
  const list = doc.createNode(wanted);
  list.flow = !isSeq(types) || types.flow;
  doc.setIn([...path, "types"], list);
}

function skipDrafts(doc, check) {
  if (skipsDrafts(check)) return;
  const rest = String(check.if ?? "").replace(DRAFT_TERMS, "");
  if (rest)
    throw new Error(
      "Move the conditions in jobs.check.if to the steps they are for; a required check must always run.",
    );
  put(doc, ["jobs", "check", "if"], CHECK_IF);
}

function guardOtherJobs(doc, data) {
  const added = !hasPr(data.on);
  const guard = added
    ? "github.event_name != 'pull_request'"
    : eventsOf(data.on).includes("closed")
      ? null
      : "github.event.action != 'closed'";
  if (!guard) return;
  for (const [id, job] of Object.entries(data.jobs ?? {})) {
    if (id === "check") continue;
    const condition = expression(job.if);
    if (!added && job.needs && !/\b(?:always|cancelled|failure)\s*\(/.test(condition)) continue;
    put(doc, ["jobs", id, "if"], condition ? `(${condition.trim()}) && ${guard}` : guard);
  }
}

function removeReuse(doc) {
  for (const [id, { steps }] of Object.entries(doc.toJS().jobs ?? {})) {
    const reuse = Array.isArray(steps) ? steps.filter(usesReuse) : [];
    if (reuse.length === 0) continue;
    const skips = reuse.map((step) => `steps.${step.id}.outputs.passed != 'true'`);
    for (const [at, step] of steps.entries())
      if (skips.includes(expression(step.if).trim())) doc.deleteIn(["jobs", id, "steps", at, "if"]);
    const list = doc.getIn(["jobs", id, "steps"], true);
    list.items = list.items.filter((_, at) => !usesReuse(steps[at]));
  }
}

function removePrAction(text) {
  const doc = parseDocument(text);
  const list = doc.getIn(["jobs", "check", "steps"], true);
  const steps = list.toJS(doc);
  if (!steps.some(usesPr)) return text;
  list.items = list.items.filter((_, at) => !usesPr(steps[at]));
  return doc.toString(YAML);
}

function allowPrRead(doc, check) {
  const permissions = doc.getIn(check.permissions ? ["jobs", "check", "permissions"] : ["permissions"], true);
  if (isMap(permissions) && !permissions.has("pull-requests")) permissions.set("pull-requests", "read");
}

function passToken(doc, { env, jobs: { check } }) {
  for (const [at, step] of check.steps.entries()) {
    const known = { ...env, ...check.env, ...step.env };
    if (step.run && runsPr(step) && !known.GITHUB_TOKEN && !known.GH_TOKEN)
      doc.setIn(["jobs", "check", "steps", at, "env", "GITHUB_TOKEN"], "${{ github.token }}");
  }
}

function syncConcurrency(doc, { concurrency, jobs }) {
  const deploy = jobs?.deploy;
  if (!cancelsRuns(concurrency) || (deploy && killsDeploys(concurrency)))
    put(doc, ["concurrency"], deploy ? DEPLOY_CONCURRENCY : CONCURRENCY, "jobs");
  if (!deploy) return;
  if (!jobs.check?.concurrency || blocksPushes(jobs.check.concurrency))
    put(doc, ["jobs", "check", "concurrency"], { group: `ci-check-${RUN_KEY}`, "cancel-in-progress": true }, "steps");
  if (!deploy.concurrency?.group)
    put(doc, ["jobs", "deploy", "concurrency"], {
      group: deploy.concurrency ?? "ci-deploy-${{ github.ref }}",
      "cancel-in-progress": false,
    });
  else if (deploy.concurrency["cancel-in-progress"] !== false)
    doc.setIn(["jobs", "deploy", "concurrency", "cancel-in-progress"], false);
}

function renameJob(doc, from) {
  const jobs = doc.get("jobs", true);
  jobs.items.find((item) => item.key.value === from).key.value = "check";
  for (const { value } of jobs.items) {
    const needs = value.get("needs", true);
    for (const item of isSeq(needs) ? needs.items : [needs]) if (item?.value === from) item.value = "check";
  }
}

const isCheckout = (step) => Boolean(step.uses?.startsWith("actions/checkout@"));
const installs = (step) =>
  !step.if &&
  !step["working-directory"] &&
  (step.uses?.startsWith(`${ACTIONS}/setup@`) || INSTALL.test(step.run ?? ""));

function insertSteps(text, added, isBefore = isCheckout) {
  const doc = parseDocument(text);
  const steps = doc.getIn(["jobs", "check", "steps"], true);
  if (steps.flow) throw new Error("Write the steps of the check job one per line before adopting jigo.");
  const before = steps.toJS(doc).findIndex(isBefore);
  const first = steps.items[0].range[0];
  const lineStart = text.lastIndexOf("\n", first - 1) + 1;
  const pad = " ".repeat(first - lineStart - 2);
  const at = before === -1 ? lineStart : steps.items[before].range[2];
  const head = text.slice(0, at);
  const lines = added.map((step) => `${pad}- ${step.replaceAll("\n", `\n${pad}  `)}\n`).join("");
  return `${head}${head.endsWith("\n") ? "" : "\n"}${lines}${text.slice(at)}`;
}

function prSteps(root, installed, hasInstall, old) {
  const node = `uses: ${SETUP_NODE}\nwith:\n  node-version: 26\n  package-manager-cache: false`;
  const when = old?.if ? `\nif: ${JSON.stringify(old.if)}` : "";
  const budget = old?.with?.["instruction-tokens"];
  const limit = budget ? `\n  JIGO_INSTRUCTION_TOKENS: ${JSON.stringify(String(budget))}` : "";
  const run = (command) =>
    `name: PR check${when}\nrun: ${command} pr\nenv:\n  GITHUB_TOKEN: ${old?.with?.token ?? "${{ github.token }}"}${limit}`;
  if (!installed) return [node, run(`npx --yes ${PACKAGE}@${releaseTag().slice(1)}`)];
  const npm = existsSync(join(root, "package-lock.json")) && !existsSync(join(root, "pnpm-lock.yaml"));
  const check = run(npm ? "npx jigo" : "pnpm exec jigo");
  if (hasInstall) return [check];
  const install = npm ? ["run: npm ci"] : ["run: npm install --global pnpm@12", "run: pnpm install --frozen-lockfile"];
  return [node, ...install, check];
}

function syncLeaks(text) {
  const { steps } = parseDocument(text).toJS().jobs.check;
  const plain = (step) => Object.keys(step).every((key) => ["name", "id", "if", "run"].includes(key));
  const inline = steps.filter((step) => [LEAKS, WORKSPACE_LEAKS].includes(step.run?.trim()));
  if (inline.length > 0 && inline.every(plain))
    return [LEAKS, WORKSPACE_LEAKS].reduce(
      (next, scan) => next.replaceAll(`run: ${scan}\n`, () => `uses: ${release("leaks")}\n`),
      text,
    );
  return scansLeaks({ steps }) ? text : insertSteps(text, [`uses: ${release("leaks")}`]);
}

function removableDuplicate({ name, data }) {
  if (name === "ci.yml" || !duplicatesCheck(name, data) || data.env) return false;
  return Object.values(data.jobs ?? {}).every(
    (job) =>
      !job.env &&
      job.steps?.every((step) => {
        if (runsPr(step) && (step.with || step.env)) return false;
        const text = (step.uses ?? step.run ?? "").trim();
        if (step.run && runsPr(step)) return /^[^\n;&|]+$/.test(text);
        return runsPr(step) || usesLeaks(step) || PLUMBING.test(text) || [LEAKS, WORKSPACE_LEAKS].includes(text);
      }),
  );
}

const freshWorkflow = () =>
  `name: CI\n\non:\n  pull_request:\n    types: [${EVENTS.join(", ")}]\n  push:\n    branches: [main, develop]\n\npermissions:\n  contents: read\n  pull-requests: read\n\nconcurrency:\n  group: ci-${RUN_KEY}\n  cancel-in-progress: true\n\njobs:\n  check:\n    name: Check\n    if: ${CHECK_IF}\n    runs-on: ubuntu-latest\n    steps:\n      - uses: ${CHECKOUT}\n        with:\n          fetch-depth: 0\n          persist-credentials: false\n      - uses: ${release("leaks")}\n      - run: test -s AGENTS.md\n      - uses: ${release("ratchet")}\n`;

const jobNames = (workflows) =>
  workflows.flatMap(({ data }) => Object.entries(data.jobs ?? {}).map(([id, job]) => job?.name ?? id));

function findCheck(workflows, installed) {
  const jobs = workflows.flatMap((workflow) =>
    Object.entries(workflow.data.jobs ?? {})
      .filter(([, job]) => Array.isArray(job.steps))
      .map(([id, job]) => ({ ...workflow, id, job })),
  );
  const lints = ({ job, data }) => installed && hasPr(data.on) && job.steps.some((s) => CHECK_SCRIPT.test(s.run ?? ""));
  return (
    jobs.find(({ job }) => job.steps.some(runsPr)) ??
    jobs.find(lints) ??
    jobs.find(({ id, job, data }) => hasPr(data.on) && (job.name ?? id).toLowerCase() === "check")
  );
}

function fetchHistory(doc, steps) {
  const checkout = steps.findIndex((step) => step.uses?.startsWith("actions/checkout@"));
  if (checkout !== -1 && steps[checkout].with?.["fetch-depth"] !== 0)
    doc.setIn(["jobs", "check", "steps", checkout, "with", "fetch-depth"], 0);
}

function configureCheck(root, installed) {
  renameScript(root);
  repin(root);
  const before = workflowFiles(root);
  const ci = join(root, ".github", "workflows", "ci.yml");
  const existing = before.find(({ name }) => name === "ci.yml");
  const found = findCheck(existing ? [existing] : before, installed);
  const source = existing ?? found;
  if (!source) {
    write(
      ci,
      insertSteps(freshWorkflow(), prSteps(root, installed, false), (step) => step.run === "test -s AGENTS.md"),
    );
    return [];
  }
  const { doc, path, data } = source;
  const original = doc.toString(YAML);
  if (data.jobs?.check && !Array.isArray(data.jobs.check.steps))
    throw new Error(`Give the check job in ${source.name} its own steps before adopting jigo.`);
  const id = data.jobs?.check ? "check" : found?.id;
  if (id && id !== "check") renameJob(doc, id);
  if (!id) {
    const job = parseDocument(freshWorkflow()).getIn(["jobs", "check"], true);
    if (!isMap(doc.get("jobs", true))) doc.set("jobs", doc.createNode({}));
    doc.get("jobs", true).items.unshift(doc.createPair("check", job));
  }
  removeReuse(doc);
  const current = doc.toJS();
  const { check } = current.jobs;
  if (current.name !== "CI") put(doc, ["name"], "CI");
  enableEvents(doc, current);
  guardOtherJobs(doc, current);
  syncConcurrency(doc, current);
  skipDrafts(doc, check);
  allowPrRead(doc, check);
  passToken(doc, current);
  if (check.name !== "Check") put(doc, ["jobs", "check", "name"], "Check");
  const duplicates = before.filter((workflow) => workflow.path !== path && removableDuplicate(workflow));
  const old = check.steps.find(usesPr);
  const steps = check.steps.filter((step) => !usesPr(step));
  const needsPr = !steps.some(runsPr);
  const needsRatchet = !check.steps.some(usesRatchet);
  if (needsPr || needsRatchet) fetchHistory(doc, check.steps);
  let text = doc.toString(YAML) === original ? read(path) : doc.toString(YAML);
  if (id && id !== "check") text = text.replaceAll(`needs.${id}.`, "needs.check.");
  if (needsPr) {
    const hasInstall = installed && steps.some(installs);
    text = insertSteps(text, prSteps(root, installed, hasInstall, old), hasInstall ? installs : isCheckout);
  }
  if (needsRatchet) text = insertSteps(text, [`uses: ${release("ratchet")}`]);
  write(ci, syncLeaks(removePrAction(text)));
  for (const old of [...(path === ci ? [] : [source]), ...duplicates]) unlinkSync(old.path);
  const kept = new Set(jobNames(workflowFiles(root)));
  return [...new Set(jobNames(before))].filter((name) => !kept.has(name));
}

function updateEntry(ecosystem, pattern) {
  return {
    "package-ecosystem": ecosystem,
    directory: "/",
    schedule: { interval: "weekly" },
    cooldown: { "default-days": 1 },
    allow: [{ "dependency-name": pattern }],
    groups: { [GROUP]: { patterns: [pattern] } },
  };
}

function dependabot(root, installed) {
  const path = join(root, ".github", "dependabot.yml");
  const original = read(path);
  const text = original && DEPENDABOT_MIGRATIONS.reduce((next, [from, to]) => next.replaceAll(from, to), original);
  const doc = text === null ? new Document({ version: 2, updates: [] }) : parseDocument(text);
  if (doc.errors.length > 0) throw new Error("Fix invalid YAML in dependabot.yml before adopting jigo.");
  const before = text === original ? doc.toString(YAML) : null;
  const wanted = [["github-actions", "mapringg/jigo*"], ...(installed ? [["npm", PACKAGE]] : [])];
  const updates = doc.get("updates", true);
  for (const [ecosystem, pattern] of wanted) {
    const index = (updates?.items ?? []).findIndex((item) => {
      const entry = item.toJSON();
      const directories = entry.directories ?? [entry.directory];
      return entry["package-ecosystem"] === ecosystem && directories.includes("/");
    });
    if (index === -1) {
      doc.addIn(["updates"], doc.createNode(updateEntry(ecosystem, pattern)));
      continue;
    }
    const groups = doc.getIn(["updates", index, "groups"], true);
    if (isMap(groups) && groups.has(GROUP)) continue;
    const rest = isMap(groups) ? groups.items : [];
    const group = doc.createNode({ [GROUP]: { patterns: [pattern] } });
    group.items.push(...rest);
    doc.setIn(["updates", index, "groups"], group);
  }
  for (const index of doc.get("updates", true).items.keys()) {
    if (doc.getIn(["updates", index, "schedule", "interval"]) !== "weekly") {
      doc.setIn(["updates", index, "schedule", "interval"], "weekly");
      doc.deleteIn(["updates", index, "schedule", "day"]);
    }
    if (!doc.hasIn(["updates", index, "cooldown"])) doc.setIn(["updates", index, "cooldown"], { "default-days": 1 });
  }
  if (doc.toString(YAML) !== before) write(path, doc.toString(YAML));
}

function removeAutomerge(root) {
  for (const name of AUTOMERGE) {
    const path = join(root, ".github", "workflows", name);
    if (existsSync(path)) unlinkSync(path);
  }
}

function pinBrowser(root) {
  const canonical = join(root, "mise.toml");
  const alternate = join(root, ".mise.toml");
  const path = existsSync(alternate) && !existsSync(canonical) ? alternate : canonical;
  const contents = read(path) ?? "";
  if (contents.includes("agent-browser")) return;
  const tool = '"npm:agent-browser" = "0.43.0"\n';
  const tools = /^\[tools\][ \t]*\n/m;
  write(
    path,
    tools.test(contents)
      ? contents.replace(tools, `$&${tool}`)
      : `${contents ? `${contents.trimEnd()}\n\n` : ""}[tools]\n${tool}`,
  );
}

export function configure(root, name, { kind = "plain", initial = false } = {}) {
  const isNewApp = kind === "app" && initial;
  const path = join(root, "package.json");
  if (isNewApp) {
    const original = read(path);
    if (original)
      write(path, original.replace(/"name":\s*"monorepo"/, `"name": ${JSON.stringify(name.toLowerCase())}`));
    const deploy = join(root, ".github", "workflows", "deploy-production.yml");
    const contents = read(deploy);
    if (contents) {
      const doc = parseDocument(contents);
      doc.set("on", "workflow_dispatch");
      write(deploy, doc.toString(YAML));
    }
  }
  const typescript = existsSync(path) ? configureTypescript(root) : null;
  if (kind === "app") pinBrowser(root);
  if (!existsSync(join(root, ".gitignore"))) write(join(root, ".gitignore"), IGNORE);
  agents(root, Boolean(typescript));
  const retired = configureCheck(root, Boolean(typescript));
  dependabot(root, Boolean(typescript));
  removeAutomerge(root);
  return {
    check: "Check",
    retired,
    updateLock: typescript?.updateLock ?? false,
    scripts: typescript?.scripts ?? [],
    layers: ["core", ...(typescript?.layers ?? [])],
  };
}
