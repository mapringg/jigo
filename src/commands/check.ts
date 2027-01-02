import path from "node:path";
import { fileURLToPath } from "node:url";

import { layoutProblems } from "../rules/file/problems.ts";
import { foldersOf } from "../rules/helpers/apps.ts";
import { ALL, present } from "../rules/helpers/git.ts";
import { isLink } from "../same/same-files.ts";
import { sameProblems } from "../same/same.ts";
import { markdownProblems } from "./markdown.ts";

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

export async function tool(name: string, args: string[], cwd = process.cwd()) {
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

async function marketingTypes(app: string) {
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

const HOME = path.join(import.meta.dirname, "../../config");
const places = await Promise.all(
  ["", "/skills", "/skills/*"].map(async (place) =>
    Array.fromAsync(
      new Bun.Glob(`{.codex,.gemini}${place}`).scan({
        dot: true,
        onlyFiles: false,
      }),
    ),
  ),
);
const isLinked = await Promise.all(
  places.flat().map(async (place) => isLink(place)),
);
const links = places.flat().filter((_, index) => isLinked[index] === true);
const SKIP = ["**/*.gen.ts", "**/next-env.d.ts", ...links].map(
  (files) => `--ignore-pattern=${files}`,
);
export const LINT = [
  "lint",
  "--no-script",
  "--config",
  path.join(HOME, "oxlint.config.ts"),
  "--no-inline-config",
  "--max-warnings=0",
  ...SKIP,
];
export const FORMAT = [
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

export async function isRoot() {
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
    ...foldersOf("marketing").map(async (app) => marketingTypes(app)),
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
