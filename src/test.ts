import path from "node:path";

import { openDoors, runClosed } from "./block.ts";
import { readSettings } from "./settings.ts";

/** The first argument of the second run, the one inside the block. */
const INSIDE = "--inside";
const FLAGS =
  /^(?:-t|--(?:test-name-pattern|bail|coverage|only-failures|watch)(?:=.*)?)$/u;
const here = (file: string) => path.join(import.meta.dirname, file);

/** A run is green only when tests ran and none was skipped. Bun itself does not ask for that. */
async function codeFrom(report: string) {
  const text = await Bun.file(report).text();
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

async function testInside([folder = "", ports = "", ...args]: string[]) {
  await openDoors(folder, ports.split(",").filter(Boolean).map(Number));
  const report = path.join(folder, "report.xml");
  const own = [
    "--isolate",
    "--preload",
    here("fake.ts"),
    "--path-ignore-patterns",
    "**/e2e/**",
    "--reporter=junit",
    `--reporter-outfile=${report}`,
  ];
  const code = await Bun.spawn([process.execPath, "test", ...own, ...args], {
    stdio: ["inherit", "inherit", "inherit"],
  }).exited;
  // A filter leaves tests out on purpose.
  if (code !== 0 || args.some((arg) => FLAGS.test(arg))) {
    return code;
  }
  return codeFrom(report);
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
