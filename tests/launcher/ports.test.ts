import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";

import { expect, onTestFinished, test } from "vitest";

import { reservePorts } from "../../tools/launcher/ports.ts";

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

test("a port stays reserved until its launch ends, however it ends", async () => {
  expect.hasAssertions();
  const store = path.join(scratch(), "ports.sqlite");
  const reserved = async () => {
    const next = launch(store, 21_300);
    return { ...next, ports: await next.next() };
  };
  const first = await reserved();
  await expect(reserved()).resolves.toHaveProperty("ports", "21302 21303");
  first.child.kill("SIGKILL");
  await once(first.child, "exit");
  await expect(reserved()).resolves.toHaveProperty("ports", "21300 21301");
});

test("a port another program listens on is skipped on every local address", async () => {
  expect.hasAssertions();
  const store = path.join(scratch(), "ports.sqlite");
  for (const [offset, host] of ["127.0.0.1", "0.0.0.0", "::"].entries()) {
    const server = createServer().listen(21_500 + offset, host);
    onTestFinished(() => void server.close());
    await once(server, "listening");
  }
  await expect(reservePorts({ web: 21_500 }, { store })).resolves.toStrictEqual(
    {
      web: 21_503,
    },
  );
});

test("reserving fails when the range has no free port", async () => {
  expect.hasAssertions();
  const store = path.join(scratch(), "ports.sqlite");
  const server = createServer();
  onTestFinished(() => void server.close());
  server.on("error", () => server.emit("taken"));
  server.on("listening", () => server.emit("taken"));
  server.listen(65_535);
  await once(server, "taken");
  await expect(reservePorts({ web: 65_535 }, { store })).rejects.toThrow(
    /no free port for web in 65535-65535/u,
  );
});

test("reservePorts keeps the names it was given in its type, and settings may be set later or left undefined", () => {
  expect.hasAssertions();
  const dir = scratch();
  writeFileSync(
    path.join(dir, "consumer.ts"),
    [
      'import type { AppSettings } from "@mapringg/jigo/e2e/app";',
      'import { reservePorts, type ReservePortsOptions } from "@mapringg/jigo/e2e/ports";',
      "export const options: ReservePortsOptions = {};",
      'options.store = "ports.sqlite";',
      'export const describe: AppSettings["describe"] = () => ({ origins: undefined });',
      "const { web, api } = await reservePorts({ web: 3000, api: 4000 });",
      "export const total: number = web + api;",
      "// @ts-expect-error",
      "export const { proxy } = await reservePorts({ web: 3000 });",
    ].join("\n"),
  );
  writeFileSync(
    path.join(dir, "tsconfig.json"),
    JSON.stringify({
      extends: path.join(jigo, "config/tsconfig.json"),
      compilerOptions: {
        types: [path.join(jigo, "node_modules", "bun-types")],
        paths: {
          "@mapringg/jigo/e2e/*": [path.join(jigo, "tools/launcher/*.ts")],
        },
      },
      include: ["consumer.ts"],
    }),
  );
  const result = spawnSync(
    process.execPath,
    [
      "--bun",
      path.join(jigo, "node_modules", ".bin", "tsc"),
      "-p",
      path.join(dir, "tsconfig.json"),
    ],
    {
      encoding: "utf8",
    },
  );
  expect(result.status, result.stdout + result.stderr).toBe(0);
});
