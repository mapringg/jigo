import { mkdir, symlink } from "node:fs/promises";
import path from "node:path";

import { foldersOf } from "./apps.ts";

type Manifest = Record<string, unknown>;

const EDITOR = "oxc.oxc-vscode";
const FILES: Record<string, unknown> = {
  ".vscode/settings.json": {
    "editor.codeActionsOnSave": { "source.fixAll.oxc": "always" },
    "editor.defaultFormatter": EDITOR,
    "editor.formatOnSave": true,
  },
  ".vscode/extensions.json": { recommendations: [EDITOR] },
  "t3.json": {
    $schema: "https://t3.codes/schema/t3.json",
    scripts: [
      {
        name: "Set up worktree",
        command: "bun install --frozen-lockfile",
        icon: "configure",
        runOnWorktreeCreate: true,
        async: false,
      },
    ],
  },
};

const IGNORED = [
  "node_modules",
  ".env*",
  "!.env.example",
  "*.local.toml",
  "*.pem",
  "coverage",
  "dist",
  "build",
  "out",
  "web-build",
  ".output",
  ".nitro",
  ".tanstack",
  ".astro",
  ".expo",
  ".e2e",
  "*.tsbuildinfo",
  "*.log",
  ".DS_Store",
];

const INSTALL = [
  "exact = true",
  "minimumReleaseAge = 86400",
  'minimumReleaseAgeExcludes = ["@mapringg/jigo"]',
];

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
  website: {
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

const asManifest = (value: unknown): Manifest =>
  Object.fromEntries(Object.entries(value ?? {}));
async function textOf(file: string) {
  const isThere = await Bun.file(file).exists();
  return isThere ? Bun.file(file).text() : "";
}
const manifestOf = async (file: string): Promise<Manifest> =>
  asManifest(JSON.parse((await textOf(file)) || "{}"));
const scriptsOf = ({ scripts }: Manifest) =>
  Object.fromEntries(
    Object.entries(asManifest(scripts)).map(([name, line]) => [
      name,
      String(line),
    ]),
  );
async function scan(glob: string) {
  const files = await Array.fromAsync(new Bun.Glob(glob).scan({ dot: true }));
  return files.toSorted();
}

async function rootScripts({ name }: Manifest) {
  const tested = await scan("apps/*/e2e.config.ts");
  return {
    app: `bun .claude/skills/verify-${String(name)}/scripts/app.mjs`,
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

const wrongLines = (
  file: string,
  scripts: Record<string, string>,
  standard: Record<string, string>,
) =>
  Object.entries(standard)
    .filter(
      ([name, line]) => scripts[name]?.split(" && ").includes(line) !== true,
    )
    .map(
      ([name, line]) =>
        `${file}: Set the script ${name} to ${JSON.stringify(line)}, as in every project. Other steps may stand beside it, joined with &&.`,
    );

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

async function rootProblems() {
  const file = "package.json";
  const manifest = await manifestOf(file);
  const scripts = scriptsOf(manifest);
  return [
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

async function appProblems(app: string, kind: string) {
  const file = `apps/${app}/package.json`;
  const manifest = await manifestOf(file);
  const scripts = scriptsOf(manifest);
  return [
    ...manifestProblems(file, manifest),
    ...wrongLines(file, scripts, await appScripts(app, kind)),
    ...(needed[kind] ?? [])
      .filter((names) => names.every((name) => scripts[name] === undefined))
      .map((names) => `${file}: Add the script ${names.join(" or ")}.`),
    ...wrongNames(file, scripts, NAMES.app),
  ];
}

const apps = Object.keys(exact).flatMap((kind) =>
  foldersOf(kind).map((app) => ({ app, kind })),
);

const linesIn = (text: string) =>
  new Set(text.split("\n").map((line) => line.trim()));

function settingsMissing(text: string) {
  const lines = linesIn(text);
  return ["env = false", ...INSTALL].filter((line) => !lines.has(line));
}

async function ignoredMissing() {
  const lines = linesIn(await textOf(".gitignore"));
  return IGNORED.filter((line) => !lines.has(line));
}

async function wrongFiles() {
  const found = await Promise.all(
    Object.entries(FILES).map(async ([file, wanted]) => {
      const text = await textOf(file);
      try {
        return Bun.deepEquals(JSON.parse(text), wanted) ? [] : [file];
      } catch {
        return [file];
      }
    }),
  );
  return found.flat();
}

const ignoreFiles = async () => {
  const mobile = new Set(
    foldersOf("mobile").map((app) => `apps/${app}/.gitignore`),
  );
  const files = await scan("apps/*/.gitignore");
  return files.filter((file) => !mobile.has(file));
};

async function missingLinks() {
  const skills = await scan(".claude/skills/*/SKILL.md");
  const links = skills.flatMap((file) =>
    [".codex", ".gemini"].map(
      (agent) => `${agent}/skills/${path.basename(path.dirname(file))}`,
    ),
  );
  const found = await Promise.all(
    links.map(async (link) => Bun.file(`${link}/SKILL.md`).exists()),
  );
  return links.filter((_, index) => found[index] === false);
}

const RUNNING = path.join(import.meta.dirname, "../package.json");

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

export async function sameProblems() {
  const settings = await textOf("bunfig.toml");
  const found = await Promise.all([
    staleInstall(),
    rootProblems(),
    ...apps.map(async ({ app, kind }) => appProblems(app, kind)),
  ]);
  const files = await wrongFiles();
  const ignored = await ignoredMissing();
  const extra = await ignoreFiles();
  const links = await missingLinks();
  return [
    ...found.flat(),
    ...settingsMissing(settings).map(
      (line) => `bunfig.toml: Add ${line}, as in every project.`,
    ),
    ...files.map(
      (file) =>
        `${file}: Run bun run fix. This file is the same in every project.`,
    ),
    ...(ignored.length > 0
      ? [`.gitignore: Run bun run fix. It lacks ${ignored.join(", ")}.`]
      : []),
    ...extra.map(
      (file) =>
        `${file}: Move what is special here to the root .gitignore, and delete this file.`,
    ),
    ...links.map(
      (link) => `${link}: Run bun run fix. It links to the skill of that name.`,
    ),
  ];
}

const place = (key: string) =>
  KEYS.includes(key) ? KEYS.indexOf(key) : KEYS.length;
const inKeyOrder = (manifest: Manifest) =>
  Object.fromEntries(
    Object.entries(manifest).toSorted(([a], [b]) => place(a) - place(b)),
  );

async function repairManifest(file: string, standard: Record<string, string>) {
  const manifest = await manifestOf(file);
  const scripts = scriptsOf(manifest);
  const isRoot = file === "package.json";
  const wrong = Object.entries(standard).filter(
    ([name, line]) =>
      scripts[name] === undefined || (isRoot && scripts[name] !== line),
  );
  const all = { ...scripts, ...Object.fromEntries(wrong) };
  const next = inKeyOrder({
    ...manifest,
    private: true,
    ...(Object.keys(all).length > 0 && {
      scripts: Object.fromEntries(
        Object.entries(all).toSorted(([a], [b]) => a.localeCompare(b)),
      ),
    }),
  });
  await Bun.write(file, `${JSON.stringify(next, null, 2)}\n`);
}

async function repairSettings() {
  const text = await textOf("bunfig.toml");
  const missing = settingsMissing(text);
  const install = missing.filter((line) => line !== "env = false");
  const named = /^\[install\]$/mu.test(text) ? text : `[install]\n\n${text}`;
  const filled = named.replace(
    /^\[install\]\n/mu,
    ["[install]", ...install, ""].join("\n"),
  );
  const isOpen = missing.includes("env = false");
  if (missing.length > 0) {
    await Bun.write(
      "bunfig.toml",
      `${isOpen ? "env = false\n\n" : ""}${filled}`,
    );
  }
}

async function repairFiles() {
  const files = await wrongFiles();
  await Promise.all(
    files.map(async (file) =>
      Bun.write(file, `${JSON.stringify(FILES[file], null, 2)}\n`),
    ),
  );
  const missing = await ignoredMissing();
  if (missing.length > 0) {
    const text = await textOf(".gitignore");
    const own = text
      .trimEnd()
      .split("\n")
      .filter((line) => !missing.includes(line.replace(/\/$/u, "")));
    await Bun.write(
      ".gitignore",
      `${[...own, ...missing].join("\n").trimStart()}\n`,
    );
  }
}

async function repairLinks() {
  const links = await missingLinks();
  await Promise.all(
    links.map(async (link) => {
      await mkdir(path.dirname(link), { recursive: true });
      await symlink(`../../.claude/skills/${path.basename(link)}`, link);
    }),
  );
}

export async function repairSame() {
  await repairManifest(
    "package.json",
    await rootScripts(await manifestOf("package.json")),
  );
  await Promise.all(
    apps.map(async ({ app, kind }) =>
      repairManifest(`apps/${app}/package.json`, await appScripts(app, kind)),
    ),
  );
  await repairSettings();
  await repairFiles();
  await repairLinks();
}
