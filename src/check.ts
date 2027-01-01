import path from "node:path";
import { fileURLToPath } from "node:url";

import { foldersOf } from "./apps.ts";
import { comments } from "./layout.ts";
import { markdownProblems } from "./markdown.ts";
import { kindOf, pattern, strayMessage } from "./places.ts";
import { repairSame, sameProblems } from "./same.ts";
import { repairShared } from "./shared-files.ts";

async function git(...args: string[]) {
  const text = await Bun.$`git ${args}`.quiet().text();
  return text.split(/[\0\n]/u).filter(Boolean);
}

const ALL = ["--cached", "--others", "--exclude-standard"];

async function present(...args: string[]) {
  const deleted = new Set(await git("ls-files", "-z", "--deleted"));
  const files = await git("ls-files", "-z", "--deduplicate", ...args);
  return files.filter((file) => !deleted.has(file));
}

function missingBeside(
  file: string,
  { kind, names }: NonNullable<ReturnType<typeof kindOf>>,
  files: string[],
) {
  return (kind.beside ?? [])
    .map((template) =>
      path.join(
        path.dirname(file),
        template.replaceAll(
          /\{(?<name>\w+)\}/gu,
          (part, name: string) => names[name] ?? part,
        ),
      ),
    )
    .filter((name) => !files.some((other) => pattern(name).test(other)))
    .map((name) => `${file}: Add ${name}. ${kind.is} needs it.`);
}

const PAGE =
  /^(?<app>apps\/[^/]+)\/src\/(?:routes|app|pages)\/(?!(?:.+\/)?(?:-|_layout\.tsx$))(?<page>.+)\.(?:tsx|astro)$/u;

function routeOf(page: string) {
  const parts = page
    .replaceAll(/\[[^\]]*\]/gu, "")
    .split(/[/.]/u)
    .filter((part) => !/^(?:[_$({+].*|index|lazy|route|)$/u.test(part));
  return parts.map((part) => part.replace(/_$/u, "")).join("/") || "home";
}

function wrongRoute(file: string, files: string[]) {
  const [app = "", route = ""] = path.dirname(file).split("/e2e/");
  const pages = files.flatMap((name) => {
    const { groups } = PAGE.exec(name) ?? {};
    return groups?.app === app ? [routeOf(groups.page ?? "")] : [];
  });
  const routes = [...new Set([...pages.toSorted(), "shared"])];
  return routes.includes(route)
    ? []
    : [
        `${file}: ${app} has no route ${route}. Name the folder in e2e/ after one of: ${routes.join(", ")}.`,
      ];
}

const ROUTE = /^(?<path>apps\/[^/]+\/src\/routes\/(?:.+\/)?[^/]+)\.tsx$/u;

function wrongPageName(file: string, files: string[]) {
  const route = ROUTE.exec(file)?.groups?.path;
  if (route === undefined) {
    return [];
  }
  const lazy = route.endsWith(".lazy") ? ".lazy" : "";
  const name = path.basename(route, lazy);
  const page = `${path.dirname(route)}/${name}`;
  const parts = name.replaceAll(/\[[^\]]*\]/gu, "x").split(".");
  if (parts.length > 1) {
    const folders = `${path.dirname(route)}/${name.split(/\.(?![^[]*\])/u).join("/")}${lazy}`;
    return [
      `${file}: Move it to ${folders}.tsx. Each part of the address is a folder.`,
    ];
  }
  return files.some((other) => other.startsWith(`${page}/`))
    ? [
        `${file}: Move it to ${page}/route${lazy}.tsx, beside the pages that it holds.`,
      ]
    : [];
}

async function textProblems(file: string, text: Record<string, string>) {
  const words = await Bun.file(file).text();
  return Object.entries(text)
    .filter(([wrong]) => new RegExp(wrong, "imu").test(words))
    .map(([, message]) => `${file}: ${message}`);
}

async function changedSince(base: string) {
  const since = await git(
    "diff",
    "-z",
    "--name-only",
    "--no-renames",
    "--diff-filter=AM",
    "--merge-base",
    base,
  );
  return [...since, ...(await present("--others", "--exclude-standard"))];
}

async function baseOf(given: string) {
  const isGiven = !/^0*$/u.test(given);
  const names = isGiven
    ? [given]
    : ["origin/develop", "origin/main", "origin/HEAD", "HEAD"];
  const known = await Promise.all(
    names.map(async (name) => {
      const { exitCode } =
        await Bun.$`git rev-parse --verify --quiet ${`${name}^{commit}`}`
          .quiet()
          .nothrow();
      return exitCode === 0;
    }),
  );
  const found = names.find((_, index) => known[index] === true);
  if (isGiven && found === undefined) {
    throw new Error(`Git does not know ${given}. Fetch it first.`);
  }
  return found;
}

export async function layoutProblems(given = "") {
  const files = await present(...ALL);
  const base = await baseOf(given);
  const changed = new Set(
    base === undefined ? files : await changedSince(base),
  );
  const hidden = await present("--cached", "--ignored", "--exclude-standard");
  const problems = await Promise.all(
    files
      .filter((file) => !file.endsWith(".md"))
      .map(async (file) => {
        const found = kindOf(file);
        if (!found) {
          return [`${file}: ${strayMessage(file)}`];
        }
        const { kind } = found;
        const text = { ...kind.text, ...comments[path.extname(file)] };
        const isOld = kind.onlyNew === true && !changed.has(file);
        const reads = Object.keys(text).length > 0 && !isOld;
        return [
          ...missingBeside(file, found, files),
          ...wrongPageName(file, files),
          ...(kind.byRoute === true ? wrongRoute(file, files) : []),
          ...(reads ? await textProblems(file, text) : []),
        ];
      }),
  );
  return [
    ...hidden.map(
      (file) =>
        `${file}: Take it out of .gitignore or out of Git. The checks skip ignored files.`,
    ),
    ...problems.flat(),
  ];
}

const BUN =
  /(?:oven\/bun(?=[\s:@]|$):?|(?<![\w-])bun@|\bbun\s*=\s*["']|bun-version: ["']?)(?<version>[\w.]*(?:-(?!(?:slim|alpine|debian|distroless)\b)[\w.]+)?)/gmu;

export async function versionProblems() {
  const files = await present(
    ...ALL,
    "*.toml",
    "*.yml",
    "*.yaml",
    "*Dockerfile*",
    "package.json",
  );
  const pins = await Promise.all(
    files.map(async (file) => {
      const text = await Bun.file(file).text();
      return [...text.matchAll(BUN)].map(({ groups }) => ({
        file,
        version: groups?.version,
      }));
    }),
  );
  if (pins.flat().length === 0) {
    return [
      `mise.toml: Add bun = "${Bun.version}", so every machine uses the same version.`,
    ];
  }
  return pins
    .flat()
    .filter(({ version }) => version !== Bun.version)
    .map(
      ({ file, version }) =>
        `${file}: Name Bun ${Bun.version}, the version in use, not ${version === "" ? "any version" : version}.`,
    );
}

async function tool(name: string, args: string[], cwd = process.cwd()) {
  const child = Bun.spawn([process.execPath, ...args], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, error, code] = await Promise.all([
    child.stdout.text(),
    child.stderr.text(),
    child.exited,
  ]);
  return code === 0 ? [] : [`${name} failed:\n${out}${error}`];
}

async function websiteTypes(app: string) {
  const folder = path.resolve("apps", app);
  try {
    await Promise.all([
      Bun.resolve("@astrojs/check", folder),
      Bun.resolve("typescript", folder),
    ]);
  } catch {
    return [
      `apps/${app}/package.json: Install @astrojs/check and typescript. Without them, nothing checks the types in .astro files.`,
    ];
  }
  return tool(
    `Types in apps/${app}`,
    ["x", "--bun", "--no-install", "astro", "check"],
    folder,
  );
}

const HOME = path.join(import.meta.dirname, "..");
const SKIP = [
  "**/*.gen.ts",
  "**/next-env.d.ts",
  ".codex/skills",
  ".gemini/skills",
].map((files) => `--ignore-pattern=${files}`);
const LINT = [
  "lint",
  "--no-script",
  "--config",
  path.join(HOME, "oxlint.config.ts"),
  "--no-inline-config",
  "--max-warnings=0",
  ...SKIP,
];
const FORMAT = [
  "fmt",
  "--no-script",
  "--no-config",
  "--no-editorconfig",
  "--sort-imports",
  "--sort-tailwindcss",
  ...SKIP,
];
const KNIP = [
  path.join(
    path.dirname(fileURLToPath(import.meta.resolve("knip/package.json"))),
    "bin/knip-bun.js",
  ),
  "--config",
  path.relative(process.cwd(), path.join(HOME, "knip.json")),
];

async function isRoot() {
  const { exitCode, stdout } = await Bun.$`git rev-parse --show-prefix`
    .quiet()
    .nothrow();
  if (exitCode === 0 && stdout.toString().trim() === "") {
    return true;
  }
  console.error("Run jigo from the root of the project's Git repository.");
  return false;
}

function report(problems: string[]) {
  for (const problem of problems) {
    console.error(problem);
  }
  return problems.length === 0 ? 0 : 1;
}

export async function check(base = "") {
  if (!(await isRoot())) {
    return 1;
  }
  const results = await Promise.all([
    layoutProblems(base),
    markdownProblems(await present(...ALL)),
    versionProblems(),
    sameProblems(),
    tool("Lint and types", LINT),
    tool("Format", [...FORMAT, "--check"]),
    ...foldersOf("website").map(async (app) => websiteTypes(app)),
    tool("Unused code", KNIP),
    tool("Unused code in production", [...KNIP, "--production"]),
  ]);
  return report(results.flat());
}

export async function markdown() {
  return (await isRoot())
    ? report(await markdownProblems(await present(...ALL)))
    : 1;
}

async function repairLint(left = 5) {
  const [found = ""] = await tool("Lint", [...LINT, "--fix"]);
  if (left > 1 && /^Fixed \d/mu.test(found)) {
    await repairLint(left - 1);
  }
}

export async function fix() {
  if (!(await isRoot())) {
    return 1;
  }
  const stops = await repairSame();
  if (stops.length > 0) {
    console.error(stops.join("\n"));
    return 1;
  }
  await repairLint();
  await repairShared();
  await tool("Format", FORMAT);
  return check();
}
