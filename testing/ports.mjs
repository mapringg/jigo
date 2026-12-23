import { once } from "node:events";
import { mkdirSync } from "node:fs";
import { createServer } from "node:net";
import { userInfo } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

const RANGE = 200;
const HOSTS = ["127.0.0.1", "0.0.0.0", "::1", "::"];
const TAKEN = new Set(["EADDRINUSE", "EACCES"]);
const NO_ADDRESS = new Set(["EADDRNOTAVAIL", "EAFNOSUPPORT"]);

function openClaims(path) {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path, { timeout: 30_000 });
  db.exec("CREATE TABLE IF NOT EXISTS claims (port INTEGER PRIMARY KEY, pid INTEGER NOT NULL) STRICT");
  return db;
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === "EPERM";
  }
}

function claim(db, port) {
  db.exec("BEGIN IMMEDIATE");
  try {
    const holder = db.prepare("SELECT pid FROM claims WHERE port = ?").get(port);
    const free = holder === undefined || !alive(holder.pid);
    if (free) db.prepare("INSERT OR REPLACE INTO claims (port, pid) VALUES (?, ?)").run(port, process.pid);
    db.exec("COMMIT");
    return free;
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

function release(db) {
  try {
    db.prepare("DELETE FROM claims WHERE pid = ?").run(process.pid);
  } catch {
    return;
  }
}

async function bindable(port, host) {
  const server = createServer();
  try {
    server.listen({ port, host, ipv6Only: host.includes(":") });
    await once(server, "listening");
  } catch (error) {
    if (TAKEN.has(error.code)) return false;
    if (NO_ADDRESS.has(error.code)) return true;
    throw error;
  }
  server.close();
  await once(server, "close");
  return true;
}

async function unused(port) {
  for (const host of HOSTS) if (!(await bindable(port, host))) return false;
  return true;
}

async function reserve(db, name, start) {
  const end = Math.min(start + RANGE, 65_536);
  for (let port = start; port < end; port += 1) {
    if (!claim(db, port)) continue;
    if (await unused(port)) return port;
    db.prepare("DELETE FROM claims WHERE port = ? AND pid = ?").run(port, process.pid);
  }
  throw new Error(`no free port for ${name} in ${start}-${end - 1}`);
}

export async function reservePorts(
  starts,
  { store = join(userInfo().homedir, ".cache", "verification", "ports.sqlite") } = {},
) {
  const db = openClaims(store);
  process.once("exit", () => release(db));
  const ports = {};
  for (const [name, start] of Object.entries(starts)) ports[name] = await reserve(db, name, start);
  return ports;
}
