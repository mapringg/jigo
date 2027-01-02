import { readdir } from "node:fs/promises";
import path from "node:path";

import { foldersOf } from "../rules/helpers/apps.ts";
import type { Manifest } from "./same-files.ts";
import {
  asManifest,
  FILES,
  ignoreProblems,
  isLink,
  repairFiles,
  repairSettings,
  replace,
  scan,
  settingsProblems,
  textOf,
  wrongFiles,
} from "./same-files.ts";
import { repairShared, sharedProblems } from "./shared-files.ts";
import { repairTsconfigs, tsconfigProblems } from "./tsconfigs.ts";

const KEYS = [
  "name",
  "private",
  "type",
  "main",
  "sideEffects",
  "files",
  "imports",
  "exports",
  "workspaces",
  "scripts",
  "dependencies",
  "devDependencies",
  "peerDependencies",
];

const E2E = "E2E_TELEMETRY_DISABLED=1 bunx --bun --no-install e2e run";
const E2E_MOBILE = "E2E_TELEMETRY_DISABLED=1 mise exec -- e2e run";
const inEveryApp = (name: string) =>
  `bun run --sequential --no-exit-on-error --workspaces --if-present ${name}`;

const exact: Record<string, Record<string, string>> = {
  api: { start: "bun src/server.ts" },
  web: { build: "bun --bun vite build", dev: "bun --bun vite dev" },
  marketing: {
    build: "bun --bun astro build",
    dev: "bun --bun astro dev",
    prepare: "bun --bun astro sync",
    preview: "bun --bun astro preview",
  },
  mobile: {},
};
const needed: Record<string, string[][]> = {
  api: [["dev"]],
  web: [["start", "preview"]],
  mobile: [["dev"]],
};

const SERVER = "src/server.ts";
const DEV = `NODE_ENV=development bun --watch ${SERVER}`;
const DEV_STEPS = new Set(
  ["", "SHUTDOWN_TIMEOUT_MS=1 "].flatMap((setting) =>
    ["", "--no-clear-screen "].map(
      (option) =>
        `NODE_ENV=development ${setting}bun --watch ${option}${SERVER}`,
    ),
  ),
);
const NAMES = {
  root: new Set(["app", "check", "fix", "test", "e2e", "e2e:report"]),
  app: new Set([
    "android",
    "build",
    "deploy",
    "dev",
    "e2e",
    "e2e:report",
    "export",
    "ios",
    "prepare",
    "preview",
    "start",
  ]),
};
const WITH_AREA = /^[a-z][a-z0-9-]*:[a-z][a-z0-9-]*$/u;

const manifestOf = async (file: string): Promise<Manifest> =>
  asManifest(JSON.parse((await textOf(file)) || "{}"));
const scriptsOf = ({ scripts }: Manifest) =>
  Object.fromEntries(
    Object.entries(asManifest(scripts)).map(([name, line]) => [
      name,
      String(line),
    ]),
  );
const launcherOf = ({ name }: Manifest) =>
  `.claude/skills/verify-${String(name)}/scripts/app.ts`;

async function rootScripts(manifest: Manifest) {
  const tested = await scan("apps/*/e2e.config.ts");
  return {
    app: `bun ${launcherOf(manifest)}`,
    check: "jigo check",
    fix: "jigo fix",
    test: "jigo test",
    ...(tested.length > 0 && {
      e2e: inEveryApp("e2e"),
      "e2e:report": inEveryApp("e2e:report"),
    }),
  };
}

async function appScripts(app: string, kind: string) {
  const isTested = await Bun.file(`apps/${app}/e2e.config.ts`).exists();
  const e2e = kind === "mobile" ? E2E_MOBILE : E2E;
  return {
    ...exact[kind],
    ...(isTested && { e2e, "e2e:report": `${e2e} --video on` }),
  };
}

const wrongNames = (
  file: string,
  scripts: Record<string, string>,
  known: Set<string>,
) =>
  Object.keys(scripts)
    .filter((name) => !known.has(name) && !WITH_AREA.test(name))
    .map(
      (name) =>
        `${file}: Name the script ${name} <area>:<verb>, such as db:migrate, or delete it. Every project uses the same names for the same work.`,
    );

const stepsOf = (script: string) => script.split(/\s*&&\s*/u);

const wrongLines = (
  file: string,
  scripts: Record<string, string>,
  standard: Record<string, string>,
) =>
  Object.entries(standard)
    .filter(([name, line]) => !stepsOf(scripts[name] ?? "").includes(line))
    .map(
      ([name, line]) =>
        `${file}: Set the script ${name} to ${JSON.stringify(line)}, as in every project. Other steps may stand beside it, joined with &&.`,
    );

const PORT_ADVICE =
  "An API with its own usual port names it in src/env.ts: PORT: serverEnv.PORT.prefault(...).";

const SETS_ADDRESS = /(?<![\w-])(?:HOST|PORT)=/u;
const ONLY_READS = /^bun (?:build|fmt|lint) [^;|&]*$/u;
const RUNS_START = /\bbun (?:run )?start(?![\w:.-])/u;
const startsServer = (step: string) =>
  RUNS_START.test(step) || (step.includes(SERVER) && !ONLY_READS.test(step));
const exports = (step: string) => step.startsWith("export ");

function serverLines(
  file: string,
  { dev = "", start = "" }: Record<string, string>,
) {
  const [devSteps, startSteps] = [stepsOf(dev), stepsOf(start)];
  const servers = devSteps.filter((step) => startsServer(step));
  return [
    ...Object.entries({ dev, start })
      .filter(([, script]) => SETS_ADDRESS.test(script))
      .map(
        ([name]) =>
          `${file}: Take HOST= and PORT= out of the script ${name}. ${PORT_ADVICE} The shell or .env can still name another one.`,
      ),
    ...(servers.some((step) => !DEV_STEPS.has(step)) ||
    (servers.length > 0 && devSteps.some((step) => exports(step)))
      ? [
          `${file}: Start the server in the script dev with ${JSON.stringify(DEV)}. Only SHUTDOWN_TIMEOUT_MS=1 before bun and --no-clear-screen after --watch may be added. Other steps may stand before it, joined with &&, but export nothing. ${PORT_ADVICE}`,
        ]
      : []),
    ...(startSteps.some((step) => exports(step))
      ? [
          `${file}: Export nothing in the script start. It runs the server as in production. For work on this machine, use dev, which has NODE_ENV=development. ${PORT_ADVICE}`,
        ]
      : []),
  ];
}

function manifestProblems(file: string, manifest: Manifest) {
  const { "#/*": sources, ...others } = asManifest(manifest.imports);
  const source = file === "package.json" ? "./*" : "./src/*";
  return [
    ...(manifest.private === true
      ? []
      : [`${file}: Add "private": true. Nobody may publish it by accident.`]),
    ...((sources ?? source) !== source || "#/*.ts" in others
      ? [`${file}: Write "#/*": "${source}" in imports, as in every project.`]
      : []),
  ];
}

const NO_NAME =
  'package.json: Add a name, such as "name": "notes", then run bunx jigo fix again. The launcher stands in .claude/skills/verify-<name>.';
const hasName = ({ name }: Manifest) =>
  typeof name === "string" && name.trim() !== "";

async function rootProblems() {
  const file = "package.json";
  const manifest = await manifestOf(file);
  if (!hasName(manifest)) {
    return [NO_NAME];
  }
  const scripts = scriptsOf(manifest);
  const launcher = launcherOf(manifest);
  const hasLauncher = await Bun.file(launcher).exists();
  return [
    ...(hasLauncher
      ? []
      : [
          `${file}: Add ${launcher}. bun run app starts it, as in every project.`,
        ]),
    ...manifestProblems(file, manifest),
    ...Object.entries(await rootScripts(manifest))
      .filter(([name, line]) => scripts[name] !== line)
      .map(
        ([name, line]) =>
          `${file}: Set the script ${name} to ${JSON.stringify(line)}, as in every project.`,
      ),
    ...wrongNames(file, scripts, NAMES.root),
  ];
}

const TOOLS = ["@mapringg/jigo", "@e2e-dev/html-reporter"];

async function missingTools(
  file: string,
  { dependencies, devDependencies }: Manifest,
) {
  const isTested = await Bun.file(
    path.join(path.dirname(file), "e2e.config.ts"),
  ).exists();
  const named = {
    ...asManifest(dependencies),
    ...asManifest(devDependencies),
  };
  return TOOLS.filter((name) => isTested && !(name in named)).map(
    (name) =>
      `${file}: Add ${name} to devDependencies. The end-to-end tests of this app load it from this folder.`,
  );
}

async function appProblems(app: string, kind: string) {
  const file = `apps/${app}/package.json`;
  const manifest = await manifestOf(file);
  const scripts = scriptsOf(manifest);
  return [
    ...manifestProblems(file, manifest),
    ...(await missingTools(file, manifest)),
    ...wrongLines(file, scripts, await appScripts(app, kind)),
    ...(kind === "api" ? serverLines(file, scripts) : []),
    ...(needed[kind] ?? [])
      .filter((names) => names.every((name) => scripts[name] === undefined))
      .map((names) => `${file}: Add the script ${names.join(" or ")}.`),
    ...wrongNames(file, scripts, NAMES.app),
  ];
}

const apps = Object.keys(exact).flatMap((kind) =>
  foldersOf(kind).map((app) => ({ app, kind })),
);

const RUNNING = path.join(import.meta.dirname, "../../package.json");

async function staleInstall() {
  const { version } = await manifestOf(RUNNING);
  const wanted = /"@mapringg\/jigo@(?<version>\d[^"]*)"/u.exec(
    await textOf("bun.lock"),
  )?.groups?.version;
  return wanted === undefined || version === "0.0.0" || version === wanted
    ? []
    : [
        `bun.lock: Run bun install. jigo ${String(version)} is installed, and this project uses ${wanted}.`,
      ];
}

const PINNED =
  /(?<=^[ \t]*uses:[ \t]+mapringg\/jigo\/\.github\/workflows\/[\w-]+\.yml)@[\w./-]+(?:[ \t]+(?:#.*)?)?$/gmu;
const workflows = async () => scan(".github/workflows/*.yml");

async function otherWorkflows() {
  const { gitHead, version } = await manifestOf(RUNNING);
  const stale = await staleInstall();
  if (typeof gitHead !== "string" || stale.length > 0) {
    return [];
  }
  const pin = `@${gitHead} # v${String(version)}`;
  const files = await workflows();
  const found = await Promise.all(
    files.map(async (file) => {
      const text = await textOf(file);
      return { file, text, next: text.replaceAll(PINNED, pin) };
    }),
  );
  return found.filter(({ text, next }) => next !== text);
}

async function workflowProblems() {
  const others = await otherWorkflows();
  return others.map(
    ({ file }) =>
      `${file}: Run bun run fix. It names the workflow of the installed jigo.`,
  );
}

async function repairWorkflows() {
  const others = await otherWorkflows();
  await Promise.all(others.map(async ({ file, next }) => replace(file, next)));
}

async function packageProblems() {
  const files = await scan("packages/*/package.json");
  const found = await Promise.all(
    files.map(async (file) => manifestProblems(file, await manifestOf(file))),
  );
  return found.flat();
}

const writtenFiles = async () => {
  const manifests = await scan("{apps,packages}/*/package.json");
  return [
    "package.json",
    ...manifests,
    "bunfig.toml",
    ".gitignore",
    ...(await workflows()),
  ];
};

const upTo = (file: string) =>
  file.split("/").map((_, index, parts) => parts.slice(0, index + 1).join("/"));

async function membersOf(folder: string) {
  try {
    const names = await readdir(folder);
    return names.map((name) => `${folder}/${name}`);
  } catch {
    return [];
  }
}

async function linkedPaths() {
  const files = [...(await writtenFiles()), ...Object.keys(FILES)];
  const members = await Promise.all(
    ["apps", "packages"].map(async (folder) => membersOf(folder)),
  );
  const folders = ["apps", "packages", ...members.flat()];
  const paths = [
    ...new Set([...files, ...folders].flatMap((file) => upTo(file))),
  ];
  const found = await Promise.all(paths.map(async (file) => isLink(file)));
  return paths
    .filter((_, index) => found[index] === true)
    .map(
      (file) =>
        `${file}: Replace this link with a real file or folder. bun run fix writes nothing until then.`,
    );
}

export async function sameProblems() {
  const linked = await linkedPaths();
  const found = await Promise.all([
    staleInstall(),
    workflowProblems(),
    rootProblems(),
    ...apps.map(async ({ app, kind }) => appProblems(app, kind)),
    packageProblems(),
    settingsProblems(),
    wrongFiles(),
    ignoreProblems(),
    tsconfigProblems(),
    sharedProblems(),
  ]);
  return [...linked, ...found.flat()];
}

const place = (key: string) =>
  KEYS.includes(key) ? KEYS.indexOf(key) : KEYS.length;
const inKeyOrder = (manifest: Manifest) =>
  Object.fromEntries(
    Object.entries(manifest).toSorted(([a], [b]) => place(a) - place(b)),
  );

async function repairManifest(
  file: string,
  standard: Record<string, string> = {},
) {
  const manifest = await manifestOf(file);
  const scripts = scriptsOf(manifest);
  const all = { ...standard, ...scripts };
  const next = inKeyOrder({
    private: true,
    ...manifest,
    ...(Object.keys(all).length > 0 && {
      scripts: Object.fromEntries(
        Object.entries(all).toSorted(([a], [b]) => a.localeCompare(b)),
      ),
    }),
  });
  await replace(file, `${JSON.stringify(next, null, 2)}\n`);
}

export async function repairSame() {
  const linked = await linkedPaths();
  if (linked.length > 0) {
    return linked;
  }
  const root = await manifestOf("package.json");
  if (!hasName(root)) {
    return [NO_NAME];
  }
  const shared = await scan("packages/*/package.json");
  await Promise.all(shared.map(async (file) => repairManifest(file)));
  await repairManifest("package.json", await rootScripts(root));
  await Promise.all(
    apps.map(async ({ app, kind }) =>
      repairManifest(`apps/${app}/package.json`, await appScripts(app, kind)),
    ),
  );
  await repairWorkflows();
  await repairSettings();
  await repairFiles();
  await repairTsconfigs();
  await repairShared();
  return [];
}
