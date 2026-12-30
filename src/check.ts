import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { foldersOf } from "./apps.ts";
import { comments } from "./layout.ts";
import { kindOf, pattern, strayMessage } from "./places.ts";
import { makePlan } from "./repair-plan.ts";
import { repairSame, sameProblems } from "./same.ts";

async function git(...args: string[]) {
  const text = await Bun.$`git ${args}`.quiet().text();
  return text.split(/[\0\n]/u).filter(Boolean);
}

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
    .filter((part) => !/^(?:[_$({+].*|index|route|)$/u.test(part));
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

async function textProblems(
  file: string,
  text: Record<string, string>,
  maxBytes = Infinity,
) {
  const { size } = Bun.file(file);
  const words = await Bun.file(file).text();
  return [
    ...(size > maxBytes
      ? [`${file}: Cut it to ${maxBytes} bytes. It has ${size}.`]
      : []),
    ...Object.entries(text)
      .filter(([wrong]) => new RegExp(wrong, "imu").test(words))
      .map(([, message]) => `${file}: ${message}`),
  ];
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
  const files = await present("--cached", "--others", "--exclude-standard");
  const base = await baseOf(given);
  const changed = new Set(
    base === undefined ? files : await changedSince(base),
  );
  const hidden = await present("--cached", "--ignored", "--exclude-standard");
  const problems = await Promise.all(
    files.map(async (file) => {
      const found = kindOf(file);
      if (!found) {
        return [`${file}: ${strayMessage(file)}`];
      }
      const { kind } = found;
      const text = { ...kind.text, ...comments[path.extname(file)] };
      const reads = Object.keys(text).length > 0 || kind.maxBytes !== undefined;
      const isOld = kind.onlyNew === true && !changed.has(file);
      return [
        ...missingBeside(file, found, files),
        ...(kind.byRoute === true ? wrongRoute(file, files) : []),
        ...(reads && !isOld
          ? await textProblems(file, text, kind.maxBytes)
          : []),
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
    "--cached",
    "--others",
    "--exclude-standard",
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

async function run(
  args: string[],
  env: Record<string, string> = {},
  cwd = process.cwd(),
) {
  const child = Bun.spawn([process.execPath, ...args], {
    cwd,
    env: { ...process.env, ...env },
    stdout: "pipe",
    stderr: "pipe",
  });
  const [out, error, code] = await Promise.all([
    child.stdout.text(),
    child.stderr.text(),
    child.exited,
  ]);
  return { code, words: `${out}${error}` };
}

async function tool(name: string, args: string[], cwd?: string) {
  const { code, words } = await run(args, {}, cwd);
  return code === 0 ? [] : [`${name} failed:\n${words}`];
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

export async function check(base = "") {
  if (!(await isRoot())) {
    return 1;
  }
  const results = await Promise.all([
    layoutProblems(base),
    versionProblems(),
    sameProblems(),
    tool("Lint and types", LINT),
    tool("Format", [...FORMAT, "--check"]),
    ...foldersOf("website").map(async (app) => websiteTypes(app)),
    tool("Unused code", KNIP),
    tool("Unused code in production", [...KNIP, "--production"]),
  ]);
  const problems = results.flat();
  for (const problem of problems) {
    console.error(problem);
  }
  return problems.length === 0 ? 0 : 1;
}

const MOST_ROUNDS = 20;

async function repairRounds(
  plan: string,
  left = MOST_ROUNDS,
): Promise<boolean> {
  const { words } = await run([...LINT, "--fix"], { JIGO_PLAN: plan });
  if (!/^Fixed \d/mu.test(words)) {
    return true;
  }
  return left > 1 && repairRounds(plan, left - 1);
}

async function repairLint() {
  const folder = await mkdtemp(path.join(tmpdir(), "jigo-"));
  const plan = path.join(folder, "plan.json");
  try {
    const files = await present("--cached", "--others", "--exclude-standard");
    await Bun.write(plan, JSON.stringify(makePlan(files)));
    return await repairRounds(plan);
  } finally {
    await rm(folder, { recursive: true });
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
  const isFinished = await repairLint();
  await tool("Format", FORMAT);
  if (!isFinished) {
    console.error(
      `The repairs did not finish in ${MOST_ROUNDS} rounds. Run jigo fix again.`,
    );
  }
  const code = await check();
  return isFinished ? code : 1;
}
