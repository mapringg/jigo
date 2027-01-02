import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import nodePath from "node:path";

import { afterAll, expect } from "vitest";

const root = await mkdtemp(nodePath.join(tmpdir(), "jigo-"));

afterAll(async () => rm(root, { recursive: true }));

const FILE = nodePath.join(
  import.meta.dirname,
  "../../src/rules/file/problems.ts",
);

export async function problemsOf(name: string, base = "", file = FILE) {
  const code = `const { ${name} } = await import("${file}"); console.log((await ${name}("${base}")).join("\\0"));`;
  const { exitCode, stdout, stderr } = await Bun.$`bun -e ${code}`
    .quiet()
    .nothrow();
  if (exitCode !== 0) {
    throw new Error(stderr.toString());
  }
  return stdout.toString().trim().split("\0").filter(Boolean);
}

export const layoutProblems = async (base?: string) =>
  problemsOf("layoutProblems", base);

export const uses = (...names: string[]) =>
  JSON.stringify({
    dependencies: Object.fromEntries(names.map((name) => [name, "1.0.0"])),
  });

export const inOrder = (names: string[]) =>
  names.toSorted((a, b) => a.localeCompare(b));

export const filesIn = (problems: string[]) =>
  inOrder(problems.map((problem) => problem.split(":")[0] ?? ""));

export const API = "apps/api/src";

export const WEB = "apps/web/src";

const LINT = `[lint]\nconfig = "${nodePath.join(import.meta.dirname, "only-jigo/oxlint.config.ts")}"\n`;

export async function repo(changes: Record<string, string> = {}) {
  const folder = nodePath.join(root, crypto.randomUUID());
  await cp(nodePath.join(import.meta.dirname, "../example"), folder, {
    recursive: true,
  });
  await Bun.write(nodePath.join(folder, "bunfig.toml"), LINT);
  await Promise.all(
    Object.entries(changes).map(async ([path, text]) =>
      Bun.write(nodePath.join(folder, path), text),
    ),
  );
  return folder;
}

export async function lint(changes: Record<string, string>) {
  const cwd = await repo(changes);
  const child = Bun.spawn([process.execPath, "lint", "-f", "unix"], {
    cwd,
    stdout: "pipe",
    stderr: "ignore",
  });
  return child.stdout.text();
}

export async function plant(path: string, from: string, to: string) {
  const text = await Bun.file(
    nodePath.join(import.meta.dirname, "../example", path),
  ).text();
  expect(text).toContain(from);
  return lint({ [path]: text.replace(from, to) });
}

export async function inRepo<T>(
  changes: Record<string, string>,
  run: () => Promise<T>,
) {
  const folder = await repo({
    "bunfig.toml": '[test]\npreload = ["@mapringg/jigo/sealed"]\n',
    ...changes,
  });
  await Bun.$`git init -q && git add -A && git -c user.name=a -c user.email=a@example.com commit -qm a`.cwd(
    folder,
  );
  const before = process.cwd();
  process.chdir(folder);
  try {
    return await run();
  } finally {
    process.chdir(before);
  }
}
