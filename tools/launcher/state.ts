import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { isObject } from "../values.ts";
import { copiesIn } from "./copies.ts";
import { identityOf, isRunning } from "./processes.ts";
import type { Held, Process } from "./processes.ts";
import type { Asked } from "./types.ts";

type Wanted = {
  readonly names: readonly string[];
  readonly options: Asked["options"];
  readonly ports: Record<string, number>;
};

export type AppRun = Wanted & {
  readonly startedAt: number;
  readonly artifactDir: string;
  readonly services: Record<string, Held & { readonly exits: boolean }>;
  readonly data: Record<string, unknown>;
  readonly prepared: number[];
  readonly launcher?: Process | undefined;
  readonly isReady?: boolean;
  readonly isStopping?: boolean;
  readonly testRun?: string | undefined;
};

type Claim = {
  readonly state: "new" | "whole" | "broken";
  readonly run: AppRun;
};

const isForUs = ({ testRun }: AppRun) => {
  const { JIGO_TEST_RUN } = process.env;
  return JIGO_TEST_RUN === undefined || JIGO_TEST_RUN === testRun;
};

export const isBusy = ({ launcher }: AppRun) => isRunning(launcher);

const isWhole = ({ isReady, services }: AppRun) =>
  isReady === true &&
  Object.values(services).every(
    (service) => service.exits || isRunning(service),
  );

const self = () => ({ pid: process.pid, identity: identityOf(process.pid) });

const folder = (name: string) =>
  mkdirSync(name, { recursive: true, mode: 0o700 });

type Saved = Omit<AppRun, "prepared"> & Partial<Pick<AppRun, "prepared">>;

const isRun = (value: unknown): value is Saved =>
  isObject(value) &&
  Array.isArray(value.names) &&
  isObject(value.services) &&
  isObject(value.ports);

function nameOf(root: string) {
  const manifest: unknown = JSON.parse(
    readFileSync(path.join(root, "package.json"), "utf8"),
  );
  return isObject(manifest) ? manifest.name : undefined;
}

export function runsOf(root: string) {
  const name = nameOf(root);
  const { XDG_CACHE_HOME = "" } = process.env;
  const home =
    XDG_CACHE_HOME === "" ? path.join(homedir(), ".cache") : XDG_CACHE_HOME;
  const cache = path.join(home, "verification");
  const checkout = createHash("sha256")
    .update(realpathSync(root))
    .digest("hex")
    .slice(0, 12);
  const session = `app-${checkout}`;
  const file = path.join(cache, "runs", `${session}.json`);
  folder(path.join(cache, "runs"));

  function read() {
    if (!existsSync(file)) {
      return undefined;
    }
    const run: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (!isRun(run)) {
      throw new Error(`${file} does not describe a run. Delete it.`);
    }
    return { ...run, prepared: run.prepared ?? copiesIn(run) };
  }
  function save(run: AppRun) {
    writeFileSync(`${file}.part`, JSON.stringify(run, null, 2), {
      mode: 0o600,
    });
    renameSync(`${file}.part`, file);
    return run;
  }
  function locked<Result>(work: (run: AppRun | undefined) => Result) {
    const lock = new DatabaseSync(`${file}.lock`, { timeout: 10_000 });
    try {
      lock.exec("BEGIN EXCLUSIVE");
      const run = read();
      if (run !== undefined && isBusy(run)) {
        throw new Error(
          "Another up or down is still working in this checkout. Try again when it is done.",
        );
      }
      return work(run);
    } finally {
      lock.close();
    }
  }
  const toStop = (run: AppRun) =>
    save({ ...run, isReady: false, isStopping: true, launcher: self() });

  const claim = (asked: Wanted) =>
    locked((old): Claim => {
      if (old !== undefined && !isForUs(old)) {
        throw new Error(
          "This checkout is up already, and not for this test run. Run down first.",
        );
      }
      if (old !== undefined) {
        return isWhole(old)
          ? { state: "whole", run: old }
          : { state: "broken", run: toStop(old) };
      }
      const startedAt = Date.now();
      const id = `${new Date(startedAt).toISOString().replaceAll(/[:.]/gu, "-")}-${process.pid}`;
      if (typeof name !== "string") {
        throw new TypeError("Give package.json a name.");
      }
      const artifactDir = path.join(cache, name, "artifacts", id);
      folder(artifactDir);
      const run = save({
        ...asked,
        startedAt,
        artifactDir,
        launcher: self(),
        services: {},
        data: {},
        prepared: [],
        testRun: process.env.JIGO_TEST_RUN,
      });
      return { state: "new", run };
    });
  const claimToStop = () =>
    locked((run) =>
      run !== undefined && isForUs(run) ? toStop(run) : undefined,
    );
  const forget = () => rmSync(file, { force: true });
  const release = (run: AppRun) => save({ ...run, launcher: undefined });
  return { session, read, save, claim, claimToStop, forget, release };
}
