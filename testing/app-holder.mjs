import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { closeSync, writeSync } from "node:fs";
import { text } from "node:stream/consumers";
import { setTimeout as sleep } from "node:timers/promises";

const LARGE = { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 };
const REPORT = 3;
const signals = ["SIGTERM", "SIGINT", "SIGHUP"];
for (const name of signals) process.on(name, () => {});

function others() {
  const { stdout, pid: ps } = spawnSync("ps", ["-A", "-o", "pid=,pgid=,stat="], { ...LARGE, env: { PATH: "/usr/bin:/bin" } });
  return stdout.split("\n").some((line) => {
    const [pid, group, state = "Z"] = line.trim().split(/\s+/u);
    return Number(group) === process.pid && ![process.pid, ps].includes(Number(pid)) && !state.startsWith("Z");
  });
}

if ((await text(process.stdin)) === "go") {
  const [cwd, file, ...args] = process.argv.slice(2);
  const child = spawn(file, args, { cwd, stdio: ["ignore", "inherit", "inherit"] });
  child.once("spawn", () => {
    try {
      writeSync(REPORT, "started");
    } catch (error) {
      console.error(`Nobody waits for this service any more: ${error.message}`);
    }
    closeSync(REPORT);
  });
  try {
    const [code, signal] = await once(child, "exit");
    process.exitCode = code ?? 1;
    console.error(`The service ended: ${signal ?? `exit code ${code}`}`);
  } catch (error) {
    process.exitCode = 1;
    console.error(`The service did not start: ${error.message}`);
  }
  if (others()) {
    process.kill(-process.pid, "SIGTERM");
    const deadline = Date.now() + 5000;
    while (others() && Date.now() < deadline) await sleep(100);
    if (others()) process.kill(-process.pid, "SIGKILL");
  }
}
process.exit();
