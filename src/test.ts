import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { asManifest, textOf } from "./same-files.ts";
import { readSettings } from "./settings.ts";

async function triesAgain(args: string[]) {
  const settings = asManifest(Bun.TOML.parse(await textOf("bunfig.toml")));
  return (
    args.some((arg) => /^--retry(?:=|$)/u.test(arg)) ||
    "retry" in asManifest(settings.test)
  );
}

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
  if (
    code !== 0 ||
    args.some((arg) =>
      /^(?:-t|--test-name-pattern|--only-failures)/u.test(arg),
    ) ||
    /<testsuites[^>]* tests="[1-9][^>]* skipped="0"/u.test(
      await Bun.file(report)
        .text()
        .catch(() => ""),
    )
  ) {
    return code;
  }
  console.error("No test ran, or a test was skipped. Repair or delete it.");
  return 1;
}

export async function test(args: string[]) {
  const { problems, env } = await readSettings();
  if (problems.length > 0) {
    console.error(problems.join("\n"));
    return 1;
  }
  if (await triesAgain(args)) {
    console.error(
      "Delete retry from the command or from bunfig.toml, and repair the test that fails now and then. What is left of a failed try can change the next test, and the run still passes.",
    );
    return 1;
  }
  const folder = await mkdtemp(path.join(tmpdir(), "jigo-"));
  try {
    return await runTests(folder, args, env);
  } finally {
    await rm(folder, { recursive: true });
  }
}
