import { join, relative } from "node:path";

import { kindOf, strayMessage } from "./shape.ts";

const git = async (...args: string[]) =>
  (await Bun.$`git ${args}`.quiet().text()).split("\n").filter(Boolean);

/** What the linter cannot see: files that are not code, missing files, sizes and database changes. */
export async function layoutProblems(base?: string) {
  const files = await git(
    "ls-files",
    "--cached",
    "--others",
    "--exclude-standard",
    "--deduplicate",
  );
  const present = new Set(files);
  const changed = new Set(
    base === undefined
      ? []
      : await git("diff", "--name-only", "--diff-filter=AM", `${base}...HEAD`),
  );
  const problems: string[] = [];
  for (const path of files) {
    const file = Bun.file(path);
    if (!(await file.exists())) continue;
    const found = kindOf(path);
    if (!found) {
      problems.push(`${path}: ${strayMessage(path)}`);
      continue;
    }
    const { kind, names } = found;
    const folder = path.slice(0, path.lastIndexOf("/") + 1);
    for (const template of kind.beside ?? []) {
      const name =
        folder +
        template.replaceAll(
          /\{(\w+)\}/gu,
          (_, key: string) => names[key] ?? "",
        );
      if (!present.has(name))
        problems.push(`${path}: Add ${name}. ${kind.is} needs it.`);
    }
    if (kind.maxBytes !== undefined && file.size > kind.maxBytes)
      problems.push(
        `${path}: Cut it to ${kind.maxBytes} bytes. It has ${file.size}.`,
      );
    if (kind.text && (kind.onlyNew !== true || changed.has(path))) {
      const text = await file.text();
      for (const [words, message] of Object.entries(kind.text))
        if (new RegExp(words, "imu").test(text))
          problems.push(`${path}: ${message}`);
    }
  }
  return problems;
}

const BUN = /(?:oven\/bun:|\bbun@|\bbun = "|bun-version: "?)(\d[\w.]*)/gu;

/** Every place that names a Bun version names this one, the version that is running. */
export async function versionProblems() {
  const files = await git(
    "ls-files",
    "*.toml",
    "*.yml",
    "*.yaml",
    "*Dockerfile*",
    "package.json",
  );
  const problems: string[] = [];
  let pins = 0;
  for (const path of files)
    for (const [, version] of (await Bun.file(path).text()).matchAll(BUN)) {
      pins += 1;
      if (version !== Bun.version)
        problems.push(
          `${path}: Name Bun ${Bun.version}, the version in use, not ${version}.`,
        );
    }
  if (pins === 0)
    problems.push(
      `mise.toml: Add bun = "${Bun.version}", so every machine uses the same version.`,
    );
  return problems;
}

async function tool(name: string, command: string[]) {
  const child = Bun.spawn(command, { stdout: "pipe", stderr: "pipe" });
  const [out, error, code] = await Promise.all([
    child.stdout.text(),
    child.stderr.text(),
    child.exited,
  ]);
  return code === 0 ? [] : [`${name} failed:\n${out}${error}`];
}

const HOME = join(import.meta.dirname, "..");
const LINT = [
  "lint",
  "--no-script",
  "--config",
  join(HOME, "oxlint.config.ts"),
  "--no-inline-config",
  "--max-warnings=0",
];
const SKIP = [
  "**/*.gen.ts",
  "**/next-env.d.ts",
  ".codex/skills",
  ".gemini/skills",
].map((path) => `--ignore-pattern=${path}`);
const FORMAT = [
  "fmt",
  "--no-script",
  "--no-config",
  "--no-editorconfig",
  "--sort-imports",
  "--sort-tailwindcss",
];
const KNIP = [
  "x",
  "--no-install",
  "knip",
  "--config",
  relative(process.cwd(), join(HOME, "knip.json")),
];

/** Runs every check with jigo's own settings. A project cannot change them. */
export async function check(base?: string) {
  const bun = process.execPath;
  const problems = await Promise.all([
    layoutProblems(base),
    versionProblems(),
    tool("Lint and types", [bun, ...LINT, ...SKIP]),
    tool("Format", [bun, ...FORMAT, ...SKIP, "--check"]),
    tool("Unused code", [bun, ...KNIP]),
    tool("Unused code in production", [bun, ...KNIP, "--production"]),
  ]);
  for (const problem of problems.flat()) console.error(problem);
  return problems.flat().length === 0 ? 0 : 1;
}

/** Repairs what a tool can repair, then checks the rest. */
export async function fix() {
  await tool("Lint", [process.execPath, ...LINT, ...SKIP, "--fix"]);
  await tool("Format", [process.execPath, ...FORMAT, ...SKIP]);
  return check();
}
