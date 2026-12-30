import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { identityOf, isRunning } from "./app-processes.mjs";

export const isBusy = ({ launcher }) => isRunning(launcher);

const isWhole = ({ isReady, services }) =>
  isReady === true && Object.values(services).every((service) => service.exits || isRunning(service));

const self = () => ({ pid: process.pid, identity: identityOf(process.pid) });

const folder = (path) => mkdirSync(path, { recursive: true, mode: 0o700 });

export function runsOf(root) {
  const { name } = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  const cache = join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "verification");
  const checkout = createHash("sha256").update(realpathSync(root)).digest("hex").slice(0, 12);
  const file = join(cache, "runs", `app-${checkout}.json`);
  folder(join(cache, "runs"));

  const read = () => (existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : undefined);
  function save(run) {
    writeFileSync(`${file}.part`, JSON.stringify(run, null, 2), { mode: 0o600 });
    renameSync(`${file}.part`, file);
    return run;
  }
  function locked(work) {
    const lock = new DatabaseSync(`${file}.lock`, { timeout: 10_000 });
    try {
      lock.exec("BEGIN EXCLUSIVE");
      const run = read();
      if (run !== undefined && isBusy(run))
        throw new Error("Another up or down is still working in this checkout. Try again when it is done.");
      return work(run);
    } finally {
      lock.close();
    }
  }
  const toStop = (run) => save({ ...run, isReady: false, isStopping: true, launcher: self() });

  const claim = (asked) =>
    locked((old) => {
      if (old !== undefined) return isWhole(old) ? { whole: old } : { broken: toStop(old) };
      const startedAt = Date.now();
      const id = `${new Date(startedAt).toISOString().replaceAll(/[:.]/gu, "-")}-${process.pid}`;
      const artifactDir = join(cache, name, "artifacts", id);
      folder(artifactDir);
      return { run: save({ ...asked, startedAt, artifactDir, launcher: self(), services: {}, data: {} }) };
    });
  const claimToStop = () => locked((run) => (run === undefined ? undefined : toStop(run)));
  const forget = () => rmSync(file, { force: true });
  const release = ({ launcher: _, ...run }) => save(run);
  return { read, save, claim, claimToStop, forget, release };
}
