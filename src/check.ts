import path from "node:path";
import { fileURLToPath } from "node:url";

import type { Kind } from "./layout.ts";
import { kindOf, strayMessage } from "./places.ts";

async function git(...args: string[]) {
  const text = await Bun.$`git ${args}`.quiet().text();
  return text.split(/[\0\n]/u).filter(Boolean);
}

async function present(...args: string[]) {
  const deleted = new Set(await git("ls-files", "-z", "--deleted"));
  const files = await git("ls-files", "-z", "--deduplicate", ...args);
  return files.filter((file) => !deleted.has(file));
}

/** The files that must exist beside this one, such as a route's test. */
function missingBeside(
  file: string,
  { kind, names }: NonNullable<ReturnType<typeof kindOf>>,
  files: Set<string>,
) {
  return (kind.beside ?? [])
    .map((template) =>
      path.join(
        path.dirname(file),
        template.replaceAll(
          /\{(?<name>\w+)\}/gu,
          (_, name: string) => names[name] ?? "",
        ),
      ),
    )
    .filter((name) => !files.has(name))
    .map((name) => `${file}: Add ${name}. ${kind.is} needs it.`);
}

async function textProblems(
  file: string,
  { text = {}, maxBytes = Infinity }: Kind,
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

/** New and changed files since the base branch, saved or not. */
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

/** The branch this work goes into: the one given, or the first that exists. */
async function baseOf(given: string) {
  // GitHub gives only zeros for a branch that is new.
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

/** What the linter cannot see: files that are not code, missing files, sizes and database changes. */
export async function layoutProblems(given = "") {
  const files = new Set(
    await present("--cached", "--others", "--exclude-standard"),
  );
  const base = await baseOf(given);
  const changed = new Set(
    base === undefined ? files : await changedSince(base),
  );
  const hidden = await present("--cached", "--ignored", "--exclude-standard");
  const problems = await Promise.all(
    [...files].map(async (file) => {
      const found = kindOf(file);
      if (!found) {
        return [`${file}: ${strayMessage(file)}`];
      }
      const { kind } = found;
      const reads = kind.text !== undefined || kind.maxBytes !== undefined;
      const isOld = kind.onlyNew === true && !changed.has(file);
      return [
        ...missingBeside(file, found, files),
        ...(reads && !isOld ? await textProblems(file, kind) : []),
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

/** Every place that names a Bun version names this one, the version that is running. */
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

async function tool(name: string, args: string[]) {
  const child = Bun.spawn([process.execPath, ...args], {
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

/** In a subfolder, the checks would skip most files and still pass. */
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

/** Runs every check with jigo's own settings. A project cannot change them. */
export async function check(base = "") {
  if (!(await isRoot())) {
    return 1;
  }
  const results = await Promise.all([
    layoutProblems(base),
    versionProblems(),
    tool("Lint and types", LINT),
    tool("Format", [...FORMAT, "--check"]),
    tool("Unused code", KNIP),
    tool("Unused code in production", [...KNIP, "--production"]),
  ]);
  const problems = results.flat();
  for (const problem of problems) {
    console.error(problem);
  }
  return problems.length === 0 ? 0 : 1;
}

/** Repairs what a tool can repair, then checks the rest. */
export async function fix() {
  if (!(await isRoot())) {
    return 1;
  }
  await tool("Lint", [...LINT, "--fix"]);
  await tool("Format", FORMAT);
  return check();
}
