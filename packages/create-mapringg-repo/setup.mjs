import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { Document, isMap, isSeq, parseDocument } from "yaml";

import { releaseSha, releaseTag } from "./release.mjs";

const PACKAGE = "@mapringg/standard";
const GROUP = "mapringg-standard";
const AUTOMERGE = join(".github", "workflows", "standard-updates.yml");
const ACTION = "mapringg/standard/.github/actions/check-pr@";
const CHECKOUT = "actions/checkout@fbc6f3992d24b796d5a048ff273f7fcc4a7b6c09 # v5.1.0";
const LEAKS =
  "git archive HEAD | docker run --rm -i --entrypoint sh ghcr.io/gitleaks/gitleaks:v8.30.1 -c 'mkdir /tmp/repo && tar -x -C /tmp/repo && gitleaks dir /tmp/repo --no-banner --redact'";
const WORKSPACE_LEAKS =
  'docker run --rm -v "$PWD:/repo" ghcr.io/gitleaks/gitleaks:v8.30.1 dir /repo --no-banner --redact';
const IGNORE = ".DS_Store\nnode_modules/\n*.local.toml\n";
const EVENTS = ["opened", "synchronize", "reopened", "edited"];
const YAML = { flowCollectionPadding: false, lineWidth: 0 };
const RULES = "standard-rules";
const HOOK =
  'sh -c \'for d in "$(git rev-parse --show-toplevel 2>/dev/null)" "$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null)/.."; do [ -x "$d/node_modules/.bin/standard-ratchet" ] && exec "$d/node_modules/.bin/standard-ratchet" "$@"; done; cat >/dev/null; [ "$1" = SessionStart ] && echo "{\\"systemMessage\\":\\"Agent guardrails are off until pnpm install runs.\\"}"; exit 0\' standard-ratchet';
const WRITES = "Edit|MultiEdit|NotebookEdit|Write";
const HOOKS = {
  claude: [
    ["SessionStart", undefined, 10],
    ["PreToolUse", "Bash", 10],
    ["PreToolUse", WRITES, 10],
    ["PostToolUse", "Bash", 10],
    ["PostToolUseFailure", "Bash", 10],
    ["Stop", undefined, 30],
  ],
  codex: [
    ["SessionStart", undefined, 10],
    ["PreToolUse", "Bash", 10],
    ["PreToolUse", `${WRITES}|apply_patch`, 10],
    ["PostToolUse", "Bash", 10],
    ["Stop", undefined, 30],
  ],
};
const SKILLS =
  /@mapringg\/standard\/\.claude\/skills\/(?:pr|capture|test-audit|review-standard|upgrade-standard)\/SKILL\.md|github\.com\/mapringg\/standard\/blob\/[^/]+\/\.claude\/skills\/(?:pr|capture)\/SKILL\.md/;

function read(path) {
  return existsSync(path) ? readFileSync(path, "utf8") : null;
}

function write(path, text) {
  if (read(path) === text) return;
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

function agents(root, installed) {
  const path = join(root, "AGENTS.md");
  const skillsRoot = installed
    ? "node_modules/@mapringg/standard/.claude/skills"
    : "https://github.com/mapringg/standard/blob/main/.claude/skills";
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
      if (doc.errors.length > 0) throw new Error(`Fix invalid workflow YAML in ${name} before adopting Standard.`);
      return { path, name, doc, data: doc.toJS() ?? {} };
    });
}

function hasPr(on) {
  if (typeof on === "string") return on === "pull_request";
  if (Array.isArray(on)) return on.includes("pull_request");
  return Boolean(on && Object.hasOwn(on, "pull_request"));
}

function enablePrEdits(doc) {
  const on = doc.get("on", true);
  if (!isMap(on)) {
    const values = isSeq(on) ? on.items.map((item) => item.value) : on?.value ? [on.value] : [];
    doc.set("on", doc.createNode(Object.fromEntries(values.map((event) => [event, null]))));
  }
  const path = ["on", "pull_request"];
  const existing = doc.getIn(path, true);
  if (!isMap(existing)) doc.setIn(path, doc.createNode({}));
  const types = doc.getIn([...path, "types"], true);
  const events = isSeq(types) ? types.items.map((item) => item.value) : [];
  if (EVENTS.some((event) => !events.includes(event))) {
    const list = doc.createNode([...new Set([...events, ...EVENTS])]);
    list.flow = !isSeq(types) || types.flow;
    doc.setIn([...path, "types"], list);
  }
}

function withLeakScan(text, id) {
  const steps = parseDocument(text).getIn(["jobs", id, "steps"], true);
  const checkout = steps.items.findIndex((item) => String(item.get?.("uses") ?? "").startsWith("actions/checkout@"));
  const first = steps.items[0].range[0];
  const lineStart = text.lastIndexOf("\n", first - 1) + 1;
  const pad = " ".repeat(first - lineStart - 2);
  const step = `${pad}- name: Scan for leaks\n${pad}  run: ${LEAKS}\n`;
  const at = checkout === -1 ? lineStart : steps.items[checkout].range[2];
  const head = text.slice(0, at);
  return `${head}${head.endsWith("\n") ? "" : "\n"}${step}${text.slice(at)}`;
}

function configureCheck(root, installed) {
  const jobs = workflowFiles(root).flatMap((workflow) =>
    Object.entries(workflow.data.jobs ?? {}).map(([id, job]) => ({ ...workflow, id, job })),
  );
  const candidates = jobs.filter(({ job }) => Array.isArray(job.steps));
  const shared = candidates.find(({ job }) => job.steps.some((s) => s.uses?.startsWith(ACTION)));
  const lint =
    installed &&
    read(join(root, ".oxlintrc.json"))?.includes("@mapringg/standard/oxlint.json") &&
    candidates.find(
      ({ job, data }) =>
        hasPr(data.on) &&
        job.steps.some((s) => /(?:\bpnpm\s+(?:run\s+)?lint\b|\.githooks\/pre-push)/.test(s.run ?? "")),
    );
  const check = shared || lint;
  if (check) {
    const { doc, path, id, job } = check;
    const before = doc.toString(YAML);
    enablePrEdits(doc);
    const actionIndex = job.steps.findIndex((s) => s.uses?.startsWith(ACTION));
    if (
      actionIndex !== -1 &&
      job.steps[actionIndex].uses !== `${ACTION}${releaseTag()}` &&
      job.steps[actionIndex].uses !== `${ACTION}${releaseSha()}`
    ) {
      const uses = doc.getIn(["jobs", id, "steps", actionIndex, "uses"], true);
      uses.value = `${ACTION}${releaseSha()}`;
      uses.comment = ` ${releaseTag()}`;
    }
    const ci = join(root, ".github", "workflows", "ci.yml");
    const rename = check.name === "standard-pr.yml" && check.data.name === "Standard" && !existsSync(ci);
    if (rename) doc.set("name", "CI");
    let text = doc.toString(YAML) === before ? read(path) : doc.toString(YAML);
    text = text.replaceAll(`run: ${WORKSPACE_LEAKS}\n`, `run: ${LEAKS}\n`);
    if (!job.steps.some((s) => s.run?.includes("gitleaks"))) text = withLeakScan(text, id);
    write(rename ? ci : path, text);
    if (rename) unlinkSync(path);
    return {
      name: job.name ?? id,
      workflow: rename ? "CI" : (check.data.name ?? `.github/workflows/${check.name}`),
    };
  }
  const name = jobs.some(({ id, job }) => (job.name ?? id).toLowerCase() === "check") ? "Standard PR" : "Check";
  const ci = join(root, ".github", "workflows", "ci.yml");
  const workflow = existsSync(ci) ? "Standard" : "CI";
  const path = existsSync(ci) ? join(root, ".github", "workflows", "standard-pr.yml") : ci;
  if (existsSync(path)) throw new Error("Resolve the existing standard-pr.yml before adopting Standard.");
  write(
    path,
    `name: ${workflow}\n\non:\n  pull_request:\n    types: [${EVENTS.join(", ")}]\n  push:\n    branches: [main, develop]\n\npermissions:\n  contents: read\n\njobs:\n  check:\n    name: ${name}\n    runs-on: ubuntu-latest\n    steps:\n      - uses: ${CHECKOUT}\n        with:\n          fetch-depth: 0\n          persist-credentials: false\n      - name: Scan for leaks\n        run: ${LEAKS}\n      - run: test -s AGENTS.md\n      - uses: ${ACTION}${releaseSha()} # ${releaseTag()}\n`,
  );
  return { name, workflow };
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
  const text = read(path);
  const doc = text === null ? new Document({ version: 2, updates: [] }) : parseDocument(text);
  if (doc.errors.length > 0) throw new Error("Fix invalid YAML in dependabot.yml before adopting Standard.");
  const before = doc.toString(YAML);
  const wanted = [["github-actions", "mapringg/standard*"], ...(installed ? [["npm", PACKAGE]] : [])];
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

function automerge(root, workflow) {
  write(
    join(root, AUTOMERGE),
    `name: Standard updates\n\non:\n  workflow_run:\n    workflows: [${JSON.stringify(workflow)}]\n    types: [completed]\n\npermissions:\n  contents: write\n  pull-requests: write\n\njobs:\n  merge:\n    if: >-\n      github.event.workflow_run.conclusion == 'success' &&\n      github.event.workflow_run.event == 'pull_request' &&\n      github.event.workflow_run.actor.login == 'dependabot[bot]' &&\n      contains(github.event.workflow_run.head_branch, '${GROUP}')\n    runs-on: ubuntu-latest\n    steps:\n      - env:\n          GH_TOKEN: \${{ github.token }}\n          BRANCH: \${{ github.event.workflow_run.head_branch }}\n          SHA: \${{ github.event.workflow_run.head_sha }}\n        run: gh pr merge "$BRANCH" --repo "$GITHUB_REPOSITORY" --squash --match-head-commit "$SHA"\n`,
  );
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

function trustStandard(root, installed) {
  if (!installed || !existsSync(join(root, "pnpm-lock.yaml"))) return;
  const path = join(root, "pnpm-workspace.yaml");
  const contents = read(path);
  const doc = contents ? parseDocument(contents) : new Document({});
  const list = doc.get("minimumReleaseAgeExclude");
  if (isSeq(list)) {
    if (list.items.some((item) => String(item.value ?? item) === PACKAGE)) return;
    list.add(doc.createNode(PACKAGE));
  } else {
    doc.set("minimumReleaseAgeExclude", doc.createNode([PACKAGE]));
  }
  write(path, doc.toString(YAML));
}

function addHooks(path, harness) {
  const text = read(path);
  const settings = text ? JSON.parse(text) : {};
  if (JSON.stringify(settings.hooks ?? {}).includes("standard-ratchet")) return;
  settings.hooks ??= {};
  for (const [event, matcher, timeout] of HOOKS[harness]) {
    const command = `${HOOK} ${event}${harness === "codex" ? " --harness codex" : ""}`;
    settings.hooks[event] = [
      ...(settings.hooks[event] ?? []),
      { ...(matcher ? { matcher } : {}), hooks: [{ type: "command", command, timeout }] },
    ];
  }
  write(path, `${JSON.stringify(settings, null, 2)}\n`);
}

function guardrails(root) {
  const path = join(root, "package.json");
  const text = read(path);
  const manifest = JSON.parse(text);
  const prepare = manifest.scripts?.prepare;
  if (!prepare?.includes(RULES)) {
    manifest.scripts = { ...manifest.scripts, prepare: prepare ? `${prepare} && ${RULES}` : RULES };
    const indent = text.match(/^[ \t]+(?=")/m)?.[0] ?? "";
    write(path, `${JSON.stringify(manifest, null, indent)}\n`);
  }
  addHooks(join(root, ".claude", "settings.json"), "claude");
  addHooks(join(root, ".codex", "hooks.json"), "codex");
}

export function configure(root, name, { kind = "plain", initial = false } = {}) {
  const isNewApp = kind === "app" && initial;
  const path = join(root, "package.json");
  const original = read(path);
  const manifest = original ? JSON.parse(original) : {};
  const current = manifest.devDependencies?.["@mapringg/standard"] ?? manifest.dependencies?.["@mapringg/standard"];
  const installed = typeof current === "string";
  const wanted = releaseTag().slice(1);
  const updateLock = installed && current !== wanted;
  if (updateLock || isNewApp) {
    let next = original ?? "{}\n";
    if (updateLock) next = next.replaceAll(`"${current}"`, `"${wanted}"`);
    if (isNewApp) next = next.replace(/"name":\s*"monorepo"/, `"name": ${JSON.stringify(name.toLowerCase())}`);
    write(path, next);
  }
  if (isNewApp) {
    const deploy = join(root, ".github", "workflows", "deploy-production.yml");
    const contents = read(deploy);
    if (contents) {
      const doc = parseDocument(contents);
      doc.set("on", "workflow_dispatch");
      write(deploy, doc.toString(YAML));
    }
  }
  if (kind === "app") pinBrowser(root);
  if (!existsSync(join(root, ".gitignore"))) write(join(root, ".gitignore"), IGNORE);
  trustStandard(root, installed || isNewApp);
  agents(root, installed);
  if (installed) guardrails(root);
  const check = configureCheck(root, installed);
  dependabot(root, installed);
  automerge(root, check.workflow);
  return { check: check.name, updateLock };
}
