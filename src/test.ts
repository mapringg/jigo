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

async function testInside([folder = "", ports = "", ...args]: string[]) {
  await openDoors(folder, ports.split(",").filter(Boolean).map(Number));
  const own = [
    "--isolate",
    "--preload",
    here("fake.ts"),
    "--path-ignore-patterns",
    "**/e2e/**",
    "--reporter=junit",
    `--reporter-outfile=${path.join(folder, REPORT)}`,
  ];
  const code = await Bun.spawn([process.execPath, "test", ...own, ...args], {
    env: { ...process.env, JIGO_MISSED: path.join(folder, MISSED) },
    stdio: ["inherit", "inherit", "inherit"],
  }).exited;
  return (await codeFrom(folder, args)) || code;
}

/** Runs `bun test` with only the project's test settings, and with no way to another machine. */
export async function test(args: string[]) {
  if (args[0] === INSIDE) {
    return testInside(args.slice(1));
  }
  const { problems, ports, env } = await readSettings();
  const wrong = args.find((arg) => arg.startsWith("-") && !FLAGS.test(arg));
  if (wrong !== undefined) {
    problems.push(`jigo test does not take ${wrong}.`);
  }
  if (problems.length > 0) {
    console.error(problems.join("\n"));
    return 1;
  }
  return runClosed(
    (folder) => [
      process.execPath,
      here("cli.ts"),
      "test",
      INSIDE,
      folder,
      ports.join(","),
      ...args,
    ],
    ports,
    env,
  );
}
