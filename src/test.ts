import path from "node:path";

import { openDoors, runClosed } from "./block.ts";
import { readSettings } from "./settings.ts";

/** The first argument of the second run, the one inside the block. */
const INSIDE = "--inside";
const here = (file: string) => path.join(import.meta.dirname, file);

async function testInside([folder = "", ports = "", ...files]: string[]) {
  await openDoors(folder, ports.split(",").filter(Boolean).map(Number));
  const own = ["--isolate", "--preload", here("fake.ts")];
  const command = [...own, "--path-ignore-patterns", "**/e2e/**", ...files];
  return Bun.spawn([process.execPath, "test", ...command], {
    stdio: ["inherit", "inherit", "inherit"],
  }).exited;
}

/** Runs `bun test` with only the project's test settings, and with no way to another machine. */
export async function test(args: string[]) {
  if (args[0] === INSIDE) {
    return testInside(args.slice(1));
  }
  const { problems, ports, env } = await readSettings();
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
