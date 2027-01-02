import { spawn } from "node:child_process";
import { once } from "node:events";
import { readdirSync, readFileSync, symlinkSync } from "node:fs";
import path from "node:path";

import { expect } from "vitest";

import { tree } from "../tree.ts";

const SHARED = path.join(import.meta.dirname, "../../src/shared");
const FASTER =
  "const slow = globalThis.setTimeout; globalThis.setTimeout = (run, ms) => slow(run, ms / 100);";

export async function run(code: string) {
  const files = readdirSync(SHARED)
    .filter((name) => name.endsWith(".ts"))
    .map((name) => [
      `lib/${name}`,
      readFileSync(path.join(SHARED, name), "utf8"),
    ]);
  const cwd = tree({
    "package.json": '{ "imports": { "#/*": "./*" } }',
    "faster.ts": FASTER,
    ...Object.fromEntries(files),
    "run.tsx": `import "./faster.ts";\n${code}`,
  });
  symlinkSync(
    path.join(import.meta.dirname, "../../node_modules"),
    path.join(cwd, "node_modules"),
  );
  const child = spawn("bun", ["run.tsx"], { cwd });
  const said = { out: "", err: "" };
  child.stdout.on("data", (part) => {
    said.out += part;
  });
  child.stderr.on("data", (part) => {
    said.err += part;
  });
  await once(child, "close");
  const line = said.out.split("\n").find((each) => each.startsWith("RESULT "));
  expect(line, said.err + said.out).toBeDefined();
  return {
    result: JSON.parse((line ?? "").slice("RESULT ".length)),
    log: said.err,
  };
}
