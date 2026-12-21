import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { Document, isSeq, parseDocument } from "yaml";

import { read, write, YAML } from "./files.mjs";
import { releasePeers, releaseTag } from "./release.mjs";

export const PACKAGE = "@mapringg/jigo";
const JIGO = "node_modules/@mapringg/jigo";
const CONFIGS = `${JIGO}/typescript`;
const RULES = "jigo rules";
const SCRIPTS = {
  lint: "oxlint",
  format: `oxfmt -c ${CONFIGS}/oxfmt.json`,
  "format:check": `oxfmt -c ${CONFIGS}/oxfmt.json --check`,
  knip: `knip -c ${CONFIGS}/knip.json && knip -c ${CONFIGS}/knip.json --production`,
  dupes: `jscpd -c ${CONFIGS}/jscpd.json .`,
};
const RENAMED = {
  "agent-docs": "no-unstructured-docs",
  "design-system": "no-loosened-rules",
  "feature-imports": "no-cross-feature-imports",
  hono: "no-loose-handlers",
  "next-data": "no-router-refresh",
  "next-routes": "no-async-pages",
  "no-put-routes": "no-unknown-methods",
  params: "no-custom-params",
  reducer: "no-multiple-reducers",
  "repo-shape": "no-stray-files",
  "server-actions": "no-inline-actions",
  tests: "no-impure-tests",
  "async-parent-children": "no-blocking-async-parents",
  "promise-prop-suffix": "no-unmarked-promise-props",
};
const LAYERS = {
  react: ["react", "next", "expo", "astro"],
  next: ["next"],
  expo: ["expo"],
  astro: ["astro"],
  hono: ["hono"],
};
const BUNDLES = { web: ["react", "next", "expo", "astro"], api: ["hono"] };
const MIGRATIONS = [
  ...Object.entries(RENAMED).map(([from, to]) => [new RegExp(`"(?:standard|jigo)/${from}"`, "g"), `"jigo/${to}"`]),
  [/node_modules\/@mapringg\/(?:standard|jigo)\/(oxlint|oxfmt|knip)\.json/g, `${CONFIGS}/$1.json`],
  [/\bstandard-rules\b/g, RULES],
  [/"standard\//g, '"jigo/'],
  [/@mapringg\/standard\b/g, PACKAGE],
];
const MIGRATED = /^(?:package\.json|\.oxlintrc\.json|tsconfig[\w.-]*\.json|pnpm-workspace\.yaml|AGENTS\.md)$/;
const NOTICE = String.raw`"{\"systemMessage\":\"Agent guardrails are off in this checkout until pnpm install runs.\",\"hookSpecificOutput\":{\"hookEventName\":\"SessionStart\",\"additionalContext\":\"Agent guardrails are off in this checkout. Run pnpm install to turn them on.\"}}"`;
const HOOK = `sh -c '${[
  String.raw`t="$(git rev-parse --show-toplevel 2>/dev/null)"`,
  String.raw`[ -x "$t/node_modules/.bin/jigo" ] && exec "$t/node_modules/.bin/jigo" ratchet "$@"`,
  String.raw`m="$(git rev-parse --path-format=absolute --git-common-dir 2>/dev/null)/.."`,
  String.raw`node -e "const r=(f)=>{try{return JSON.parse(require(\"fs\").readFileSync(f,\"utf8\"))}catch{return {}}},n=\"@mapringg/jigo\",w=r(process.argv[1]),p=w.devDependencies?.[n]??w.dependencies?.[n];process.exit(typeof p===\"string\"&&p===r(process.argv[2]).version?0:1)" "$t/package.json" "$m/node_modules/@mapringg/jigo/package.json" 2>/dev/null && [ -x "$m/node_modules/.bin/jigo" ] && exec "$m/node_modules/.bin/jigo" ratchet "$@"`,
  "cat >/dev/null",
  `[ "$1" = SessionStart ] && echo ${NOTICE}`,
  "exit 0",
].join("; ")}' jigo-ratchet`;
const GENERATED = /^sh -c '[\s\S]*' jigo-ratchet(?= |$)/;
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

function walk(root, visit, dir = "") {
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === ".git") continue;
    const rel = dir ? `${dir}/${entry.name}` : entry.name;
    if (entry.isDirectory()) walk(root, visit, rel);
    else visit(entry.name, join(root, rel));
  }
}

function migrate(root) {
  walk(root, (name, path) => {
    if (MIGRATED.test(name))
      write(
        path,
        MIGRATIONS.reduce((next, [from, to]) => next.replace(from, to), read(path)),
      );
  });
}

function layers(root) {
  const wanted = new Set();
  walk(root, (name, path) => {
    if (name !== "package.json") return;
    const manifest = JSON.parse(read(path));
    const deps = new Set(
      ["dependencies", "devDependencies", "peerDependencies"].flatMap((field) => Object.keys(manifest[field] ?? {})),
    );
    if (deps.has("react-native") && !deps.has("expo")) return;
    for (const layer of Object.keys(LAYERS)) if (LAYERS[layer].some((dep) => deps.has(dep))) wanted.add(layer);
  });
  return ["typescript", ...Object.keys(LAYERS).filter((layer) => wanted.has(layer))];
}

function extend(root, wanted) {
  const path = join(root, ".oxlintrc.json");
  const config = JSON.parse(read(path) ?? "{}");
  const current = config.extends ?? [];
  const bundled = Object.entries(BUNDLES).flatMap(([bundle, layers]) =>
    current.includes(`./${JIGO}/${bundle}/oxlint.json`) ? layers : [],
  );
  const missing = wanted
    .filter((layer) => !bundled.includes(layer))
    .map((layer) => `./${JIGO}/${layer}/oxlint.json`)
    .filter((entry) => !current.includes(entry));
  if (missing.length > 0) write(path, `${JSON.stringify({ ...config, extends: [...current, ...missing] }, null, 2)}\n`);
}

function install(root, manifest, text) {
  const current = manifest.devDependencies?.[PACKAGE] ?? manifest.dependencies?.[PACKAGE];
  const wanted = releaseTag().slice(1);
  if (current === wanted && manifest.scripts?.prepare?.includes(RULES)) return false;
  const indent = text.match(/^[ \t]+(?=")/m)?.[0] ?? "";
  const next = { ...manifest };
  if (typeof current === "string") {
    const field = manifest.devDependencies?.[PACKAGE] === undefined ? "dependencies" : "devDependencies";
    next[field] = { ...manifest[field], [PACKAGE]: wanted };
  } else {
    next.devDependencies = { ...manifest.devDependencies, [PACKAGE]: wanted };
    for (const [name, version] of Object.entries(releasePeers()))
      if (!manifest.dependencies?.[name] && !manifest.devDependencies?.[name]) next.devDependencies[name] = version;
    next.scripts = { ...SCRIPTS, ...manifest.scripts };
  }
  const prepare = next.scripts?.prepare;
  if (!prepare?.includes(RULES))
    next.scripts = { ...next.scripts, prepare: prepare ? `${prepare} && ${RULES}` : RULES };
  write(join(root, "package.json"), `${JSON.stringify(next, null, indent)}\n`);
  return current !== wanted;
}

function trust(root) {
  if (!existsSync(join(root, "pnpm-lock.yaml"))) return;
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
  const ours = (hook) => typeof hook?.command === "string" && GENERATED.test(hook.command);
  if (
    Object.values(settings.hooks ?? {})
      .flat()
      .some((group) => Array.isArray(group?.hooks) && group.hooks.some(ours))
  ) {
    const current = (hook) => (ours(hook) ? { ...hook, command: hook.command.replace(GENERATED, () => HOOK) } : hook);
    const hooks = Object.fromEntries(
      Object.entries(settings.hooks).map(([event, groups]) => [
        event,
        groups.map((group) => (Array.isArray(group.hooks) ? { ...group, hooks: group.hooks.map(current) } : group)),
      ]),
    );
    const next = `${JSON.stringify({ ...settings, hooks }, null, 2)}\n`;
    if (next !== text) write(path, next);
    return;
  }
  const hooks = {};
  for (const [event, groups] of Object.entries(settings.hooks ?? {})) {
    const kept = groups.filter((group) => !JSON.stringify(group).includes("standard-ratchet"));
    if (kept.length > 0) hooks[event] = kept;
  }
  for (const [event, matcher, timeout] of HOOKS[harness]) {
    const command = `${HOOK} ${event}${harness === "codex" ? " --harness codex" : ""}`;
    hooks[event] = [
      ...(hooks[event] ?? []),
      { ...(matcher ? { matcher } : {}), hooks: [{ type: "command", command, timeout }] },
    ];
  }
  write(path, `${JSON.stringify({ ...settings, hooks }, null, 2)}\n`);
}

export function configureTypescript(root) {
  migrate(root);
  const path = join(root, "package.json");
  const text = read(path);
  const manifest = JSON.parse(text);
  const updateLock = install(root, manifest, text);
  const included = layers(root);
  extend(root, included);
  trust(root);
  addHooks(join(root, ".claude", "settings.json"), "claude");
  addHooks(join(root, ".codex", "hooks.json"), "codex");
  return { updateLock, scripts: Object.keys(manifest.scripts ?? {}), layers: included };
}
