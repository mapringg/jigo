import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { asManifest, textOf } from "./same-files.ts";
import { readSettings } from "./settings.ts";

const TIMEOUT = "--timeout=30000";
const REFUSED = {
  retry:
    "Delete retry from the command or from bunfig.toml, and repair the test that fails now and then. What is left of a failed try can change the next test, and the run still passes.",
  concurrent:
    "Delete concurrent from the command or from bunfig.toml. Tests that run at the same time share the fakes, the clock and the settings, so one test changes another.",
};

async function refusedSetting(args: string[]) {
  const settings = asManifest(Bun.TOML.parse(await textOf("bunfig.toml")));
  const names = [
    ...args,
    ...Object.keys(asManifest(settings.test)).map((key) => `--${key}`),
  ];
  return Object.entries(REFUSED).find(([name]) =>
    names.some((each) =>
      new RegExp(`^--${name}(?:TestGlob)?(?:=|$)`, "u").test(each),
    ),
  )?.[1];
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
  const command = [process.execPath, "test", TIMEOUT, ...args, ...own];
  const code = await Bun.spawn(command, {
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
  const refused = await refusedSetting(args);
  if (refused !== undefined) {
    console.error(refused);
    return 1;
  }
  const folder = await mkdtemp(path.join(tmpdir(), "jigo-"));
  try {
    return await runTests(folder, args, env);
  } finally {
    await rm(folder, { recursive: true });
  }
}
