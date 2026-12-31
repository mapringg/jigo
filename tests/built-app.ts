import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, symlinkSync } from "node:fs";
import path from "node:path";

import { expect, onTestFinished } from "vitest";

import { tree } from "./tree.ts";

const JIGO = path.join(import.meta.dirname, "..");
const SHARED = path.join(JIGO, "src/shared");
const MODULES = path.join(JIGO, "node_modules");
const BUILD = "node_modules/vite/bin/vite.js";
export const LIVE = { ...process.env, NODE_ENV: "production" };

export function freePort() {
  const probe = Bun.serve({ port: 0, fetch: () => new Response() });
  const { port } = probe;
  void probe.stop(true);
  return port;
}

export async function startBuilt(files: Record<string, string>) {
  const shared = readdirSync(SHARED).map((name) => [
    `src/lib/${name}`,
    readFileSync(path.join(SHARED, name), "utf8"),
  ]);
  const cwd = tree({ ...files, ...Object.fromEntries(shared) });
  mkdirSync(path.join(cwd, "node_modules"));
  for (const name of readdirSync(MODULES)) {
    if (name !== ".nitro") {
      symlinkSync(
        path.join(MODULES, name),
        path.join(cwd, "node_modules", name),
      );
    }
  }
  const built = spawnSync(process.execPath, ["--bun", BUILD, "build"], {
    cwd,
    env: LIVE,
    encoding: "utf8",
  });
  expect(built.status, built.stdout + built.stderr).toBe(0);
  const address = `http://127.0.0.1:${freePort()}`;
  const app = spawn(process.execPath, [".output/server/index.mjs"], {
    cwd,
    env: { ...LIVE, HOST: "127.0.0.1", PORT: new URL(address).port },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const printed: string[] = [];
  for (const output of [app.stdout, app.stderr]) {
    output.on("data", (part) => printed.push(String(part)));
  }
  onTestFinished(() => void app.kill());
  const status = async () => {
    const answer = await fetch(address).catch(() => undefined);
    return answer?.status;
  };
  await expect.poll(status, { timeout: 10_000 }).toBeDefined();
  return { address, cwd, printed };
}
