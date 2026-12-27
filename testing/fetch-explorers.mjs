import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const SOURCE = join(import.meta.dirname, "explore");
const FILES = ["package.json", "bun.lock", "bunfig.toml"];
// The app has its own e2e, and Claude its own program, so neither is fetched.
const INSTALL = ["install", "--frozen-lockfile", "--ignore-scripts", "--omit=optional", "--omit=peer"];

export function fetchExplorers() {
  const files = FILES.map((name) => [name, readFileSync(join(SOURCE, name))]);
  const hash = createHash("sha256").update(`${process.platform} ${process.arch}`);
  for (const [, content] of files) hash.update(content);
  const cache = join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "jigo", "explore");
  const folder = join(cache, hash.digest("hex").slice(0, 16));
  if (existsSync(folder)) return folder;

  console.error(`Fetching the explore packages into ${folder}. The next run reuses them.`);
  mkdirSync(cache, { recursive: true });
  const partial = mkdtempSync(join(cache, "partial-"));
  try {
    for (const [name, content] of files) writeFileSync(join(partial, name), content);
    execFileSync("bun", INSTALL, { cwd: partial, stdio: ["ignore", 2, 2] });
    if (!existsSync(folder)) renameSync(partial, folder);
  } catch (cause) {
    if (!existsSync(folder)) throw new Error("jigo could not fetch the explore packages; see bun above.", { cause });
  } finally {
    rmSync(partial, { recursive: true, force: true });
  }
  return folder;
}
