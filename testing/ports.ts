import { once } from "node:events";
import { mkdirSync } from "node:fs";
import { createServer } from "node:net";
import { userInfo } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { codeOf } from "./values.ts";

const RANGE = 200;
const HOSTS = ["127.0.0.1", "0.0.0.0", "::1", "::"];
const TAKEN = new Set<unknown>(["EADDRINUSE", "EACCES"]);
const NO_ADDRESS = new Set<unknown>(["EADDRNOTAVAIL", "EAFNOSUPPORT"]);

export type ReservePortsOptions = { readonly store?: string };

function openClaims(store: string) {
  mkdirSync(path.dirname(store), { recursive: true });
  const db = new DatabaseSync(store, { timeout: 30_000 });
  db.exec(
    "CREATE TABLE IF NOT EXISTS claims (port INTEGER PRIMARY KEY, pid INTEGER NOT NULL) STRICT",
  );
  return db;
}

function isAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return codeOf(error) === "EPERM";
  }
}

function claim(db: DatabaseSync, port: number) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const holder = db
      .prepare("SELECT pid FROM claims WHERE port = ?")
      .get(port);
    const isFree = holder === undefined || !isAlive(Number(holder.pid));
    if (isFree) {
      db.prepare("INSERT OR REPLACE INTO claims (port, pid) VALUES (?, ?)").run(
        port,
        process.pid,
      );
    }
    db.exec("COMMIT");
    return isFree;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function release(db: DatabaseSync) {
  try {
    return db.prepare("DELETE FROM claims WHERE pid = ?").run(process.pid);
  } catch {
    return undefined;
  }
}

async function isBindable(port: number, host: string) {
  const server = createServer();
  try {
    server.listen({ port, host, ipv6Only: host.includes(":") });
    await once(server, "listening");
  } catch (error) {
    const code = codeOf(error);
    if (TAKEN.has(code)) {
      return false;
    }
    if (NO_ADDRESS.has(code)) {
      return true;
    }
    throw error;
  }
  server.close();
  await once(server, "close");
  return true;
}

async function isUnused(port: number) {
  for (const host of HOSTS) {
    if (!(await isBindable(port, host))) {
      return false;
    }
  }
  return true;
}

async function reserve(db: DatabaseSync, name: string, start: number) {
  const end = Math.min(start + RANGE, 65_536);
  for (let port = start; port < end; port += 1) {
    if (claim(db, port)) {
      if (await isUnused(port)) {
        return port;
      }
      db.prepare("DELETE FROM claims WHERE port = ? AND pid = ?").run(
        port,
        process.pid,
      );
    }
  }
  throw new Error(`no free port for ${name} in ${start}-${end - 1}`);
}

const DEFAULT_STORE = path.join(
  userInfo().homedir,
  ".cache",
  "verification",
  "ports.sqlite",
);

export async function reservePorts<Name extends string>(
  starts: Readonly<Record<Name, number>>,
  { store = DEFAULT_STORE }: ReservePortsOptions = {},
): Promise<Record<Name, number>> {
  const db = openClaims(store);
  process.once("exit", () => release(db));
  const ports: Record<Name, number> = { ...starts };
  for (const name in ports) {
    if (Object.hasOwn(ports, name)) {
      ports[name] = await reserve(db, name, starts[name]);
    }
  }
  return ports;
}
