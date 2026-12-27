import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { openDoors, runClosed } from "./block.ts";
import { readSettings } from "./settings.ts";

/** The first argument of the second run, the one inside the block. */
const INSIDE = "--inside";
const REPORT = "report.xml";
const MISSED = "missed.txt";
const FLAGS =
  /^(?:-t|--(?:test-name-pattern|bail|coverage|only-failures|watch)(?:=.*)?)$/u;
const here = (file: string) => path.join(import.meta.dirname, file);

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
async function codeFrom(folder: string, args: string[]) {
  const missed = Bun.file(path.join(folder, MISSED));
  if (!(await missed.exists())) {
    console.error("The shared fake did not load, so nothing is proven.");
    return 1;
  }
  const calls = await missed.text();
  if (calls !== "") {
    console.error(
      `Nothing answers these calls. Add a fake for each:\n${calls}`,
    );
    return 1;
  }
  // A filter leaves tests out on purpose.
  return args.some((arg) => FLAGS.test(arg))
    ? 0
    : codeOfCount(await Bun.file(path.join(folder, REPORT)).text());
}

/** The project's own bunfig.toml, with the fake before its preloads: one could keep the real fetch. */
async function withFake(folder: string) {
  const own = Bun.file("bunfig.toml");
  const config = (
    (await own.exists()) ? Bun.TOML.parse(await own.text()) : {}
  ) as { test?: { preload?: string | string[] } };
  const preload = [here("fake.ts"), config.test?.preload ?? []].flat();
  const file = path.join(folder, "bunfig.toml");
  await Bun.write(
    file,
    Bun.TOML.stringify({ ...config, test: { ...config.test, preload } }),
  );
  return file;
}

async function runTests(
  folder: string,
  args: string[],
  env: Record<string, string | undefined>,
) {
  const own = [
    "--isolate",
    `--config=${await withFake(folder)}`,
    "--path-ignore-patterns",
    "**/e2e/**",
    "--reporter=junit",
    `--reporter-outfile=${path.join(folder, REPORT)}`,
  ];
  const code = await Bun.spawn([process.execPath, "test", ...own, ...args], {
    env: { ...env, JIGO_MISSED: path.join(folder, MISSED) },
    stdio: ["inherit", "inherit", "inherit"],
  }).exited;
  return (await codeFrom(folder, args)) || code;
}

async function testInside([folder = "", ports = "", ...args]: string[]) {
  const [bait = 0, ...databases] = ports.split(",").map(Number);
  await openDoors(folder, bait, databases);
  return runTests(folder, args, process.env);
}

/** A Mac has no such block. Clean settings and the fake still hold, and Bun loads no .env file by itself. */
async function testOnMac(args: string[], env: Record<string, string>) {
  console.error(
    "The network is not closed on this Mac. CI runs the same tests on Linux with the network closed.",
  );
  const folder = await mkdtemp(path.join(tmpdir(), "jigo-"));
  try {
    return await runTests(folder, args, {
      ...env,
      BUN_OPTIONS: "--no-env-file",
    });
  } finally {
    await rm(folder, { recursive: true });
  }
}

/** Runs `bun test` with only the project's test settings, and on Linux with no way to another machine. */
export async function test(args: string[]) {
  if (args[0] === INSIDE) {
    return testInside(args.slice(1));
  }
  const { problems, ports, env } = await readSettings();
  problems.push(
    ...args
      .filter((arg) => arg.startsWith("-") && !FLAGS.test(arg))
      .map((arg) => `jigo test does not take ${arg}.`),
  );
  if (problems.length > 0) {
    console.error(problems.join("\n"));
    return 1;
  }
  if (process.platform === "darwin") {
    return testOnMac(args, env);
  }
  return runClosed(
    (folder, bait) => [
      process.execPath,
      here("cli.ts"),
      "test",
      INSIDE,
      folder,
      [bait, ...ports].join(","),
      ...args,
    ],
    ports,
    env,
  );
}
