import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { connect } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { applyText, listProblems, squash } from "../core/parity-list.mjs";

const load = createRequire(import.meta.url);
const START_LIMIT = 600_000;
const READ_LIMIT = 120_000;
const FAILING = new Set(["different", "unreliable", "failed"]);
const VERDICTS = ["same", "accepted", "empty", ...FAILING];
const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);

function applied(text, side, rules) {
  const used = new Set();
  let result = text;
  for (const { id, text: rule } of rules) {
    if (rule.side !== "both" && rule.side !== side) continue;
    const next = applyText(result, rule);
    if (next !== result) used.add(id);
    result = next;
  }
  return { result, used };
}

export function comparePart(oldText, newText, decisions = []) {
  const [before, after] = [squash(oldText), squash(newText)];
  const noData = decisions.find(({ kind }) => kind === "no-data");
  const rules = decisions.filter(({ kind }) => kind !== "no-data");
  const shown = { old: before, new: after };
  if (before === "" && after === "")
    return noData
      ? { verdict: "empty", why: `${noData.id}: ${noData.reason}` }
      : { verdict: "different", why: "both apps are empty, which proves nothing; choose an input with data" };
  if (noData) return { verdict: "different", why: `there is data now, so remove ${noData.id}`, ...shown };
  const [left, right] = [applied(before, "old", rules), applied(after, "new", rules)];
  const unused = rules.filter(({ id }) => !left.used.has(id) && !right.used.has(id)).map(({ id }) => id);
  if (unused.length > 0)
    return { verdict: "different", why: `remove ${unused.join(", ")}, which changes nothing here`, ...shown };
  if (left.result !== right.result)
    return { verdict: "different", why: "the texts differ", old: left.result, new: right.result };
  if (rules.length === 0) return { verdict: "same" };
  return {
    verdict: "accepted",
    why: rules.map(({ id, reason, decided }) => `${id}: ${reason} (${decided})`).join("; "),
  };
}

function around(text, at) {
  return JSON.stringify(text.slice(Math.max(0, at - 30), at + 60));
}

function describe({ part, verdict, why, old, new: next }) {
  const line = `  ${part}: ${verdict}${why ? `, ${why}` : ""}`;
  if (old === undefined) return line;
  let at = 0;
  while (at < old.length && old[at] === next[at]) at += 1;
  return `${line}\n    old: ${around(old, at)}\n    new: ${around(next, at)}`;
}

async function within(limit, name, work) {
  const timer = new AbortController();
  const late = sleep(limit, null, { signal: timer.signal }).then(() => {
    throw new Error(`${name} took longer than ${limit / 1000} seconds`);
  });
  try {
    return await Promise.race([work(), late]);
  } finally {
    timer.abort();
    late.catch(() => null);
  }
}

function checkedParts(item, side, parts) {
  const wanted = Object.keys(item.parts).toSorted();
  const got = Object.keys(parts ?? {}).toSorted();
  if (wanted.join("\n") !== got.join("\n"))
    throw new Error(
      `read returned the parts ${JSON.stringify(got)} of the ${side} app, but the list has ${JSON.stringify(wanted)}`,
    );
  const wrong = got.find((part) => typeof parts[part] !== "string");
  if (wrong !== undefined) throw new Error(`read returned no text for ${wrong} of the ${side} app`);
  return parts;
}

async function compareItem(item, { read, origins, now, browserArgs, decisions }) {
  const side = async (name) =>
    checkedParts(
      item,
      name,
      await within(READ_LIMIT, `reading ${item.id}`, () =>
        read({ side: name, item, path: item[name], origin: origins[name], now, browserArgs }),
      ),
    );
  try {
    const first = await side("old");
    const candidate = await side("new");
    const second = await side("old");
    return Object.entries(item.parts).map(([part, ids]) => {
      if (squash(first[part]) !== squash(second[part]))
        return {
          part,
          verdict: "unreliable",
          why: "the old app gave two different answers; fix the clock or the input",
        };
      const named = ids.map((id) => ({ id, ...decisions[id] }));
      return { part, ...comparePart(first[part], candidate[part], named) };
    });
  } catch (error) {
    return [{ part: "read", verdict: "failed", why: error.message }];
  }
}

function launcher(children) {
  return (side, command, args = [], { cwd, env = {} } = {}) => {
    if (side !== "old" && side !== "new") throw new Error('launch needs the side "old" or "new" first');
    const child = spawn(command, args, {
      cwd,
      detached: true,
      stdio: ["ignore", "ignore", "inherit"],
      env: { ...process.env, ...env, JIGO_PARITY_SIDE: side },
    });
    child.on("error", (error) => console.error(`  could not start ${command}: ${error.message}`));
    children.push(child);
    return child;
  };
}

function signal(child, name) {
  try {
    process.kill(-child.pid, name);
    return true;
  } catch {
    return false;
  }
}

async function stopAll(children) {
  const started = children.filter(({ pid }) => pid !== undefined);
  for (const child of started) signal(child, "SIGTERM");
  for (let waited = 0; waited < 5000 && started.some((child) => signal(child, 0)); waited += 100) await sleep(100);
  for (const child of started) signal(child, "SIGKILL");
}

function isAlive(pid) {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}

function answers(host, port) {
  return new Promise((resolve) => {
    const socket = connect({ host, port });
    socket.once("connect", () => resolve(true)).once("error", () => resolve(false));
    socket.once("connect", () => socket.destroy());
  });
}

function provenHosts(proof, name) {
  return readdirSync(proof)
    .map((file) => ({ file, match: /^(\w+-\d+)-(\d+)-\d+-\d+\.port$/.exec(file) }))
    .filter(({ match }) => match?.[1] === name && isAlive(Number(match[2])))
    .map(({ file }) => readFileSync(join(proof, file), "utf8"));
}

async function originOf(app, side, proof) {
  const url = URL.canParse(app?.[side]) ? new URL(app[side]) : null;
  if (!url || !LOCAL.has(url.hostname))
    throw new Error(`start must return the ${side} app's origin on this machine, such as http://localhost:3000`);
  const hosts = url.hostname === "localhost" ? ["127.0.0.1", "::1"] : [url.hostname.replace(/^\[|\]$/g, "")];
  const port = Number(url.port);
  const serving = await Promise.all(hosts.map((host) => answers(host, port)));
  const proven = provenHosts(proof, `${side}-${port}`);
  const unproven = hosts.find((host, at) => serving[at] && !proven.includes(host));
  if (unproven)
    throw new Error(
      `the server at ${unproven} port ${port} did not prove that it refuses outside addresses; start the ${side} app with launch, as a Node process, on a port nothing else uses`,
    );
  if (!serving.includes(true)) throw new Error(`nothing answers at ${url.origin}, the ${side} app's origin`);
  return url.origin;
}

const HOSTS = "MAP * ~NOTFOUND , EXCLUDE localhost , EXCLUDE *.localhost , EXCLUDE 127.0.0.1 , EXCLUDE [::1]";

async function compareAll(list, items, { start, read }) {
  const proof = mkdtempSync(join(tmpdir(), "jigo-parity-"));
  const children = [];
  const now = new Date().toISOString();
  const outside = Object.keys(list.outside);
  process.once("exit", () => {
    for (const child of children) signal(child, "SIGKILL");
    rmSync(proof, { recursive: true, force: true });
  });
  for (const name of ["SIGHUP", "SIGINT", "SIGTERM"]) process.once(name, () => process.exit(130));
  Object.assign(process.env, {
    JIGO_PARITY_NOW: now,
    JIGO_PARITY_OUTSIDE: JSON.stringify(outside),
    JIGO_PARITY_PROOF: proof,
    JIGO_PARITY_SIDE: "runner",
  });
  load("./parity-guard.cjs");
  try {
    const launch = launcher(children);
    const app = await within(START_LIMIT, "start", () => start({ launch, now }));
    const origins = { old: await originOf(app, "old", proof), new: await originOf(app, "new", proof) };
    const browserArgs = [`--host-resolver-rules=${[HOSTS, ...outside.map((host) => `EXCLUDE ${host}`)].join(" , ")}`];
    const counts = Object.fromEntries(VERDICTS.map((verdict) => [verdict, 0]));
    for (const item of items) {
      const results = await compareItem(item, { read, origins, now, browserArgs, decisions: list.decisions });
      for (const { verdict } of results) counts[verdict] += 1;
      const lines = results.filter(({ verdict }) => verdict !== "same").map(describe);
      console.log([`${item.id}: ${lines.length === 0 ? "same" : ""}`.trim(), ...lines].join("\n"));
    }
    for (const side of ["old", "new"]) await originOf(app, side, proof);
    const log = join(proof, "refused.log");
    const refused = existsSync(log) ? [...new Set(readFileSync(log, "utf8").trim().split("\n"))].toSorted() : [];
    if (refused.length > 0) console.log(`Refused outside addresses: ${refused.join(", ")}`);
    console.log(VERDICTS.map((verdict) => `${counts[verdict]} ${verdict}`).join(", "));
    return VERDICTS.some((verdict) => FAILING.has(verdict) && counts[verdict] > 0) ? 1 : 0;
  } finally {
    await stopAll(children);
  }
}

async function run(scripts, hooks, [id, ...extra]) {
  const list = JSON.parse(readFileSync(join(dirname(scripts), "parity.json"), "utf8"));
  const apis = list.apps?.filter?.((app) => list.items?.every?.((item) => item?.app !== app || !item?.controls)) ?? [];
  const problems = listProblems(list, { apis });
  if (problems.length > 0) throw new Error(`fix parity.json first:\n${problems.join("\n")}`);
  const ported = list.items.filter(({ status }) => status === "ported");
  const items = id === undefined ? ported : ported.filter((item) => item.id === id);
  if (extra.length > 0 || (id !== undefined && items.length === 0))
    throw new Error(
      `pass one ported item, or nothing for all: ${ported.map((item) => item.id).join(", ") || "none is ported yet"}`,
    );
  if (items.length === 0) {
    console.log("Nothing is ported yet, so nothing was compared.");
    return 0;
  }
  return compareAll(list, items, hooks);
}

export async function runParity(scripts, hooks) {
  let code = 1;
  try {
    code = await run(scripts, hooks, process.argv.slice(2));
  } catch (error) {
    console.error(`parity stopped: ${error.message}`);
  }
  process.exit(code);
}
