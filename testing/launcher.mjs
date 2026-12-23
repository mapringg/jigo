import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:http";
import { text } from "node:stream/consumers";

async function run(script, args, signal) {
  const child = spawn(process.execPath, [script, ...args], { signal, stdio: ["ignore", "pipe", "inherit"] });
  const { promise: closed, resolve } = Promise.withResolvers();
  let error;
  child.once("error", (cause) => {
    error = cause;
  });
  child.once("close", resolve);
  const [stdout, code] = await Promise.all([text(child.stdout), closed]);
  if (error !== undefined) throw error;
  return { stdout, code };
}

function failure(args, stdout) {
  return new Error(`The verify launcher's ${args.join(" ")} failed: ${stdout.trim() || "its reason is above"}`);
}

function parse(args, stdout) {
  try {
    return JSON.parse(stdout);
  } catch {
    throw failure(args, stdout);
  }
}

async function status(script, signal) {
  const { stdout } = await run(script, ["status"], signal);
  return parse(["status"], stdout);
}

async function stop(script) {
  const { stdout, code } = await run(script, ["down"]);
  if (code !== 0) throw failure(["down"], stdout);
}

export function launcherService({ script, up = ["up"], startupTimeout, shutdownTimeout = 60_000 }) {
  return {
    startupTimeout,
    shutdownTimeout,
    async *start({ signal }) {
      const running = await status(script, signal);
      if (process.env.EXPLORE_RUNNING === "1" && process.argv[2] === "explore") {
        if (running.status === "down" || running.ok !== true)
          throw new Error(`EXPLORE_RUNNING=1 needs a healthy launcher. Start it once with ${up.join(" ")}.`);
        yield {};
        return;
      }
      if (running.status !== "down")
        throw new Error(
          "The verify launcher is already up, so its build or data may be old. Run its down command first.",
        );
      try {
        const { stdout, code } = await run(script, up, signal);
        if (code !== 0 || parse(up, stdout).ok !== true) throw failure(up, stdout);
        yield {};
      } finally {
        await stop(script);
      }
    },
  };
}

export async function serveDoor({ script, origin, port, home = "/" }) {
  const { origins } = await status(script);
  const signedIn = origins?.[origin];
  if (signedIn === undefined) throw new Error(`The verify launcher is not up with a ${origin} origin`);
  const door = createServer(({ url }, response) => {
    response.writeHead(307, { location: `${signedIn}${url === "/" ? home : url}` });
    response.end();
  });
  door.listen(port, "127.0.0.1");
  await once(door, "listening");
}
