import { mkdtemp, rm } from "node:fs/promises";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

/** The first argument of the second run, the one inside the block. */
const INSIDE = "--inside";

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
  // Docker and local databases also listen on files in /run.
  return ["bwrap", ...closed, "--tmpfs", "/run", ...command];
}

async function run(command: string[]) {
  return Bun.spawn(command, {
    // A NODE_ENV from .env could choose the real database.
    env: { ...process.env, NODE_ENV: "test" },
    stdio: ["inherit", "inherit", "inherit"],
  }).exited;
}

async function testInside(folder: string, ports: number[], files: string[]) {
  if (process.platform !== "darwin") {
    await Promise.all(
      ports.map(async (port) => relay(local(port), door(folder, port))),
    );
  }
  const sealed = path.join(import.meta.dirname, "sealed.ts");
  const own = ["--preload", sealed, "--path-ignore-patterns", "**/e2e/**"];
  return run([process.execPath, "test", ...own, ...files]);
}

async function testBlocked(ports: number[], args: string[]) {
  const folder = await mkdtemp(path.join(tmpdir(), "jigo-"));
  try {
    await Promise.all(
      ports.map(async (port) => relay(door(folder, port), local(port))),
    );
    const cli = path.join(import.meta.dirname, "cli.ts");
    return await run(
      block([process.execPath, cli, "test", INSIDE, folder, ...args]),
    );
  } finally {
    await rm(folder, { recursive: true });
  }
}

function parse(args: string[]) {
  const isPort = (index: number) => args[index - 1] === "--with";
  return {
    ports: args.filter((_, index) => isPort(index)).map(Number),
    files: args.filter((arg, index) => arg !== "--with" && !isPort(index)),
  };
}

/** Runs `bun test` with no network. `--with 27017` lets one local store through. */
export async function test(args: string[]) {
  if (args[0] === INSIDE) {
    const [, folder = "", ...rest] = args;
    const { ports, files } = parse(rest);
    return testInside(folder, ports, files);
  }
  return testBlocked(parse(args).ports, args);
}
