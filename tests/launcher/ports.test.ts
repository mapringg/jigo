import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";

import { expect, onTestFinished, test } from "vitest";

const jigo = path.join(import.meta.dirname, "../..");
const LAUNCH = `
import { once } from "node:events";
import { createServer } from "node:net";
import { reservePorts } from ${JSON.stringify(path.join(jigo, "tools/launcher/ports.ts"))};
const [store, start] = process.argv.slice(1);
const { web, api } = await reservePorts({ web: Number(start), api: Number(start) }, { store });
console.log(web + " " + api);
await once(process.stdin, "data");
for (const port of [web, api]) await once(createServer().listen(port, "127.0.0.1"), "listening");
console.log("listening");
await once(process.stdin, "data");
process.exit();
`;

function scratch() {
  const dir = mkdtempSync(path.join(tmpdir(), "jigo-ports-"));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function launch(store: string, start: number) {
  const child = spawn(
    process.execPath,
    ["--input-type=module", "-e", LAUNCH, store, String(start)],
    {
      stdio: ["pipe", "pipe", "inherit"],
    },
  );
  onTestFinished(() => void child.kill("SIGKILL"));
  const lines = createInterface({ input: child.stdout })[
    Symbol.asyncIterator
  ]();
  return {
    child,
    next: async () => {
      const { value = "" } = await lines.next();
      return value;
    },
    go: () => child.stdin.write("\n"),
  };
}

test("launches that reserve at once and listen later never share a port", async () => {
  expect.hasAssertions();
  const store = path.join(scratch(), "ports.sqlite");
  const launches = Array.from({ length: 24 }, () => launch(store, 21_000));
  const lines = await Promise.all(launches.map(async ({ next }) => next()));
  const ports = lines.flatMap((line) => line.split(" "));
  expect(new Set(ports).size).toBe(48);
  for (const { go } of launches) {
    go();
  }
  expect(
    new Set(await Promise.all(launches.map(async ({ next }) => next()))),
  ).toStrictEqual(new Set(["listening"]));
});
