import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { hasProcesses, identityOf, isRunning } from "./app-processes.mjs";

export const isStarting = ({ launcher }) => isRunning(launcher);

export function runsOf(root) {
  const { name } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const home = join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "verification", name);
  const file = join(home, "runs", `app-${createHash("sha256").update(root).digest("hex").slice(0, 12)}.json`);
  mkdirSync(join(home, "runs"), { recursive: true });

  const read = () => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined);
  function save(run) {
    writeFileSync(`${file}.part`, JSON.stringify(run, null, 2), { mode: 0o600 });
    renameSync(`${file}.part`, file);
  }
  function locked(work) {
    const lock = new DatabaseSync(`${file}.lock`, { timeout: 10_000 });
    try {
      lock.exec("BEGIN EXCLUSIVE");
      return work();
    } finally {
      lock.close();
    }
  }
  const claim = (asked) =>
    locked(() => {
      const old = read();
      if (old !== undefined && isStarting(old)) throw new Error("Another up is starting in this checkout.");
      if (old !== undefined) return { old };
      const startedAt = Date.now();
      const id = `${new Date(startedAt).toISOString().replaceAll(/[:.]/gu, "-")}-${process.pid}`;
      const run = {
        ...asked,
        startedAt,
        artifactDir: join(home, "artifacts", id),
        launcher: { pid: process.pid, identity: identityOf(process.pid) },
        services: {},
        data: {},
      };
      mkdirSync(run.artifactDir, { recursive: true });
      save(run);
      return { run };
    });
  const forget = ({ artifactDir }) =>
    locked(() => {
      if (read()?.artifactDir === artifactDir) rmSync(file);
    });
  return { read, save, claim, forget };
}

export const processesOf = ({ services }) => Object.entries(services).filter(([, service]) => hasProcesses(service));
