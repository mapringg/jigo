import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { readSettings } from "./settings.ts";

function codeOfCount(text: string) {
  const count = (name: string) =>
    Number(
      new RegExp(`<testsuites[^>]*\\s${name}="(\\d+)"`, "u").exec(text)?.[1],
    );
  if (count("tests") > 0 && count("skipped") === 0) {
    return 0;
  }
  console.error("No test ran, or a test was skipped. Repair or delete it.");
  return 1;
}

/** A run is green only when tests ran, none was skipped and every call was answered. */
async function runTests(
  folder: string,
  args: string[],
  env: Record<string, string>,
) {
  const report = path.join(folder, "report.xml");
  const missed = path.join(folder, "missed.txt");
  const own = [
    "--isolate",
    "--preload",
    path.join(import.meta.dirname, "fake.ts"),
    "--path-ignore-patterns",
    "**/e2e/**",
    "--reporter=junit",
    `--reporter-outfile=${report}`,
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
  // These options leave tests out on purpose.
  return code !== 0 ||
    args.some((arg) => /^(?:-t|--test-name-pattern|--only-failures)/u.test(arg))
    ? code
    : codeOfCount(
        await Bun.file(report)
          .text()
          .catch(() => ""),
      );
}

/** Runs `bun test` with only the project's test settings, and with the shared fake. */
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
