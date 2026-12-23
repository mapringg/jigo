import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { Scope } from "./scope.mjs";
import { BROKEN, bare, keyOf, parse, textOf, walk } from "./source.mjs";

const RUN = "E2E_TELEMETRY_DISABLED=1 e2e run";
const EXPLORE = "E2E_TELEMETRY_DISABLED=1 e2e explore";
const REPORT = `${RUN} --video on`;
const CHANGED = /^E2E_TELEMETRY_DISABLED=1 e2e run --changed-since origin\/[\w.-]+(?:\/[\w.-]+)*$/;
const ROOT_RUN = "pnpm -r --workspace-concurrency=1 --no-bail --if-present";
const AREAS = "#e2e/areas.fixture.ts";
const literal = (value) => (node) => node?.type === "Literal" && node.value === value;
const digits = (node) => node?.type === "Literal" && /^[1-9]\d*$/.test(node.raw);
const listOf = (node, checks) =>
  node?.type === "ArrayExpression" &&
  node.elements.length === checks.length &&
  checks.every((check, index) => check(bare(node.elements[index])));
const named = (name) => (node) => node?.type === "Identifier" && node.name === name;

const SETTINGS = [
  ["tests", (node) => listOf(node, [(item) => textOf(item) === "e2e/*.test.ts"]), 'tests: ["e2e/*.test.ts"]'],
  ["targets", (node) => listOf(node, [(item) => item?.type === "ObjectExpression"]), "targets with exactly one target"],
  [
    "agents",
    (node) => node?.type === "CallExpression" && named("explorers")(bare(node.callee)),
    "agents: explorers({ context })",
  ],
  ["filters", (node) => listOf(node, [named("areas")]), "filters: [areas]"],
  ["retries", literal(0), "retries: 0"],
  ["workers", digits, "workers: 1 or a higher whole number in digits"],
  ["cache", literal("off"), 'cache: "off"'],
  [
    "reporters",
    (node) =>
      listOf(node, [
        literal("list"),
        (item) => item?.type === "CallExpression" && named("htmlReporter")(item.callee) && item.arguments.length === 0,
      ]),
    'reporters: ["list", htmlReporter()]',
  ],
];

const EXPLORERS = "@mapringg/jigo/e2e/explorers";
const SHARED_AREAS = "@mapringg/jigo/e2e/areas";
const AREAS_HELP = `Export const areas = changedAreas({ ... }), with changedAreas imported from "${SHARED_AREAS}".`;

const scriptsOf = (root, file) =>
  existsSync(join(root, file)) ? (JSON.parse(readFileSync(join(root, file), "utf8")).scripts ?? {}) : {};

function importsName(program, source, name) {
  return program.body.some(
    (node) =>
      node.type === "ImportDeclaration" &&
      node.source.value === source &&
      node.specifiers.some(({ local, imported }) => local.name === name && imported?.name === name),
  );
}

function areasProblem(root, file) {
  const { program, broken } = parse(file, readFileSync(join(root, file), "utf8"));
  if (broken) return BROKEN;
  const exported = program.body
    .filter(({ type }) => type === "ExportNamedDeclaration")
    .flatMap(({ declaration }) => declaration?.declarations ?? [])
    .find(({ id }) => id.name === "areas");
  const call = bare(exported?.init);
  const isShared = named("changedAreas")(call?.callee) && importsName(program, SHARED_AREAS, "changedAreas");
  return isShared ? null : AREAS_HELP;
}

function exportedConfig(program) {
  const value = bare(program.body.find(({ type }) => type === "ExportDefaultDeclaration")?.declaration);
  if (value?.type !== "Identifier") return value;
  const declared = program.body
    .filter(({ type }) => type === "VariableDeclaration")
    .flatMap(({ declarations }) => declarations)
    .find(({ id }) => id.name === value.name);
  return bare(declared?.init);
}

function uses(program, exported) {
  const scope = new Scope(program);
  const binding = scope.find(exported);
  let count = 0;
  walk(program, (node, ancestors) => {
    const parent = ancestors.at(-1);
    const isKey =
      (!parent?.computed && (parent?.property === node || parent?.key === node)) ||
      (parent?.type === "ImportSpecifier" && parent.imported === node);
    if (node.type === "Identifier" && node.name === exported.name && !isKey && scope.find(node) === binding) count += 1;
  });
  return count;
}

function configProblems(root, file) {
  if (!existsSync(join(root, file)))
    return [
      `Add it: import { areas } from "${AREAS}" and { explorers } from "${EXPLORERS}", and export defineConfig({ ... }) as the default, with ${SETTINGS.map(([, , wanted]) => wanted).join(", ")}.`,
    ];
  const { program, broken } = parse(file, readFileSync(join(root, file), "utf8"));
  if (broken) return [BROKEN];
  const config = exportedConfig(program);
  const settings = bare(config?.arguments?.[0]);
  if (!named("defineConfig")(config?.callee) || settings?.type !== "ObjectExpression")
    return ["Export defineConfig({ ... }) as the default, with the settings written inside it."];
  const found = [];
  if (settings.properties.some(({ type }) => type === "SpreadElement"))
    found.push("Write every setting in defineConfig instead of spreading an object into it.");
  const exported = bare(program.body.find(({ type }) => type === "ExportDefaultDeclaration").declaration);
  if (exported.type === "Identifier" && uses(program, exported) > 2)
    found.push(
      `Use ${exported.name} only in export default, so the settings inside defineConfig are the ones that run.`,
    );
  for (const [key, passes, wanted] of SETTINGS) {
    const values = settings.properties.filter((item) => keyOf(item) === key).map(({ value }) => bare(value));
    if (values.length !== 1 || !passes(values[0])) found.push(`Set ${wanted}.`);
  }
  if (!importsName(program, AREAS, "areas")) found.push(`Import { areas } from "${AREAS}".`);
  if (!importsName(program, EXPLORERS, "explorers")) found.push(`Import { explorers } from "${EXPLORERS}".`);
  return found;
}

export function layoutProblems(root, app, files) {
  const found = configProblems(root, `${app}/e2e.config.ts`).map((message) => `${app}/e2e.config.ts: ${message}`);
  const scripts = scriptsOf(root, `${app}/package.json`);
  if (scripts.e2e !== RUN) found.push(`${app}/package.json: Set the e2e script to "${RUN}".`);
  if (!CHANGED.test(scripts["e2e:changed"] ?? ""))
    found.push(`${app}/package.json: Set the e2e:changed script to "${RUN} --changed-since origin/<base>".`);
  if (scripts["e2e:explore"] !== EXPLORE)
    found.push(`${app}/package.json: Set the e2e:explore script to "${EXPLORE}".`);
  if (scripts["e2e:report"] !== REPORT) found.push(`${app}/package.json: Set the e2e:report script to "${REPORT}".`);
  const areas = `${app}/e2e/areas.fixture.ts`;
  if (!files.includes(areas))
    found.push(`${areas}: Add the map from folder to test tag that e2e:changed reads. ${AREAS_HELP}`);
  else {
    const problem = areasProblem(root, areas);
    if (problem) found.push(`${areas}: ${problem}`);
  }
  for (const file of files)
    if (file.startsWith(`${app}/e2e/`) && !/^[^/]+\.(?:test|fixture)\.ts$/.test(file.slice(app.length + 5)))
      found.push(`${file}: Keep e2e/ flat, with only <flow>.test.ts and <name>.fixture.ts files; move or rename this.`);
  return found;
}

export function rootScriptProblems(root) {
  const scripts = scriptsOf(root, "package.json");
  return ["e2e", "e2e:changed", "e2e:report"]
    .filter((name) => scripts[name] !== `${ROOT_RUN} ${name}`)
    .map((name) => `package.json: Set the ${name} script to "${ROOT_RUN} ${name}".`);
}
