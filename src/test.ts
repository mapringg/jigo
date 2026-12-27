import { mkdtemp, rm } from "node:fs/promises";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

const INSIDE = "JIGO_TEST_INSIDE";

type Address = { path: string } | { host: string; port: number };

/** Passes one local port through a file, the only door in the network block. */
async function relay(from: Address, to: Address) {
  const server = createServer((socket) => {
    const other = connect(to);
    socket.pipe(other).pipe(socket);
    socket.on("error", () => other.destroy());
    other.on("error", () => socket.destroy());
  });
  const { promise, resolve, reject } = Promise.withResolvers<undefined>();
  server.once("error", reject);
  server.listen(from, () => resolve(undefined));
  await promise;
}

const local = (port: number) => ({ host: "127.0.0.1", port });
const door = (folder: string, port: number) => ({
  path: path.join(folder, String(port)),
});

const MAC = `(version 1)(allow default)(deny network-outbound)
(allow network-outbound (remote unix-socket) (remote ip "localhost:*"))`;

function block(command: string[]) {
  if (process.platform === "darwin") {
    return ["sandbox-exec", "-p", MAC, ...command];
  }
  if (Bun.which("bwrap") === null) {
    throw new Error("Install bubblewrap, which closes the network for tests.");
  }
  const closed = ["--unshare-net", "--die-with-parent", "--dev-bind", "/", "/"];
  return ["bwrap", ...closed, ...command];
}

async function run(command: string[], env: Record<string, string> = {}) {
  return Bun.spawn(command, {
    env: { ...process.env, ...env },
    stdio: ["inherit", "inherit", "inherit"],
  }).exited;
}

async function testInside(folder: string, ports: number[], files: string[]) {
  if (process.platform !== "darwin") {
    await Promise.all(
      ports.map(async (port) => relay(local(port), door(folder, port))),
    );
  }
  return run([process.execPath, "test", ...files]);
}

async function testBlocked(ports: number[], args: string[]) {
  const folder = await mkdtemp(path.join(tmpdir(), "jigo-"));
  try {
    await Promise.all(
      ports.map(async (port) => relay(door(folder, port), local(port))),
    );
    const cli = path.join(import.meta.dirname, "cli.ts");
    return await run(block([process.execPath, cli, "test", ...args]), {
      [INSIDE]: folder,
    });
  } finally {
    await rm(folder, { recursive: true });
  }
}

/** Runs `bun test` with no network. `--with 27017` lets one local store through. */
export async function test(args: string[]) {
  const isPort = (index: number) => args[index - 1] === "--with";
  const ports = args.filter((_, index) => isPort(index)).map(Number);
  const files = args.filter((arg, index) => arg !== "--with" && !isPort(index));
  const inside = process.env[INSIDE];
  if (inside !== undefined) {
    return testInside(inside, ports, files);
  }
  return testBlocked(ports, args);
}
