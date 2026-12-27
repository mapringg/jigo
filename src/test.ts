import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { readSettings } from "./settings.ts";

async function runTests(
  folder: string,
  args: string[],
  env: Record<string, string>,
) {
  const missed = path.join(folder, "missed.txt");
  const own = [
    "--isolate",
    "--preload",
    path.join(import.meta.dirname, "fake.ts"),
    "--path-ignore-patterns",
    "**/e2e/**",
  ];
  const code = await Bun.spawn([process.execPath, "test", ...args, ...own], {
    env: { ...env, JIGO_MISSED: missed },
    stdio: ["inherit", "inherit", "inherit"],
  }).exited;
  if (await Bun.file(missed).exists()) {
    console.error(
      `Nothing answers these calls. Add a fake for each:\n${await Bun.file(missed).text()}`,
    );
    return 1;
  }
  return code;
}

export async function test(args: string[]) {
  const { problems, env } = await readSettings();
  if (problems.length > 0) {
    console.error(problems.join("\n"));
    return 1;
  }
  const folder = await mkdtemp(path.join(tmpdir(), "jigo-"));
  try {
    return await runTests(folder, args, env);
  } finally {
    await rm(folder, { recursive: true });
  }
}
