import { deepEqual, equal, rejects } from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";

import { reservePorts } from "../testing/ports.ts";

const jigo = join(import.meta.dirname, "..");
const LAUNCH = `
import { once } from "node:events";
import { createServer } from "node:net";
import { reservePorts } from ${JSON.stringify(join(jigo, "testing", "ports.ts"))};
const [store, start] = process.argv.slice(1);
const { web, api } = await reservePorts({ web: Number(start), api: Number(start) }, { store });
console.log(web + " " + api);
await once(process.stdin, "data");
for (const port of [web, api]) await once(createServer().listen(port, "127.0.0.1"), "listening");
console.log("listening");
await once(process.stdin, "data");
process.exit();
`;

function scratch(t) {
  const dir = mkdtempSync(join(tmpdir(), "jigo-ports-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function launch(t, store, start) {
  const child = spawn(process.execPath, ["--input-type=module", "-e", LAUNCH, store, String(start)], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  t.after(() => child.kill("SIGKILL"));
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  return { child, next: async () => (await lines.next()).value, go: () => child.stdin.write("\n") };
}

test("launches that reserve at once and listen later never share a port", async (t) => {
  const store = join(scratch(t), "ports.sqlite");
  const launches = Array.from({ length: 24 }, () => launch(t, store, 21_000));
  const ports = (await Promise.all(launches.map(({ next }) => next()))).flatMap((line) => line.split(" "));
  equal(new Set(ports).size, 48);
  for (const { go } of launches) go();
  deepEqual(new Set(await Promise.all(launches.map(({ next }) => next()))), new Set(["listening"]));
});

test("a port stays reserved until its launch ends, however it ends", async (t) => {
  const store = join(scratch(t), "ports.sqlite");
  const reserved = async () => {
    const next = launch(t, store, 21_300);
    return { ...next, ports: await next.next() };
  };
  const first = await reserved();
  equal((await reserved()).ports, "21302 21303");
  first.child.kill("SIGKILL");
  await once(first.child, "exit");
  equal((await reserved()).ports, "21300 21301");
});

test("a port another program listens on is skipped on every local address", async (t) => {
  const store = join(scratch(t), "ports.sqlite");
  for (const [offset, host] of ["127.0.0.1", "0.0.0.0", "::"].entries()) {
    const server = createServer().listen(21_500 + offset, host);
    t.after(() => server.close());
    await once(server, "listening");
  }
  deepEqual(await reservePorts({ web: 21_500 }, { store }), { web: 21_503 });
});

test("reserving fails when the range has no free port", async (t) => {
  const store = join(scratch(t), "ports.sqlite");
  const server = createServer();
  t.after(() => server.close());
  server.on("error", () => server.emit("taken"));
  server.on("listening", () => server.emit("taken"));
  server.listen(65_535);
  await once(server, "taken");
  await rejects(reservePorts({ web: 65_535 }, { store }), /no free port for web in 65535-65535/);
});

test("reservePorts keeps the names it was given in its type, and settings may be set later or left undefined", (t) => {
  const dir = scratch(t);
  writeFileSync(
    join(dir, "consumer.ts"),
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
    join(dir, "tsconfig.json"),
    JSON.stringify({
      extends: join(jigo, "tsconfig.json"),
      compilerOptions: {
        types: [join(jigo, "node_modules", "bun-types")],
        paths: { "@mapringg/jigo/e2e/*": [join(jigo, "testing", "*.ts")] },
      },
      include: ["consumer.ts"],
    }),
  );
  const result = spawnSync(join(jigo, "node_modules", ".bin", "tsc"), ["-p", join(dir, "tsconfig.json")], {
    encoding: "utf8",
  });
  equal(result.status, 0, result.stdout + result.stderr);
});
