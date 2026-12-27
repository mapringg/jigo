import { mkdtemp, rm } from "node:fs/promises";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

const INSIDE = "JIGO_TEST_INSIDE";

/** Passes one local port through a file, the only door in the network block. */
async function relay(from: number | string, to: number | string) {
  const server = createServer((socket) => {
    const other = connect(
      typeof to === "string" ? { path: to } : { port: to, host: "127.0.0.1" },
    );
    socket.pipe(other).pipe(socket);
    socket.on("error", () => other.destroy());
    other.on("error", () => socket.destroy());
  });
  const { promise, resolve, reject } = Promise.withResolvers<undefined>();
  server.once("error", reject);
  if (typeof from === "string") server.listen(from, () => resolve(undefined));
  else server.listen(from, "127.0.0.1", () => resolve(undefined));
  await promise;
}

const MAC = `(version 1)(allow default)(deny network-outbound)
(allow network-outbound (remote unix-socket) (remote ip "localhost:*"))`;

function block(command: string[]) {
  if (process.platform === "darwin")
    return ["sandbox-exec", "-p", MAC, ...command];
  if (Bun.which("bwrap") === null)
    throw new Error("Install bubblewrap, which closes the network for tests.");
  return [
    "bwrap",
    "--unshare-net",
    "--die-with-parent",
    "--dev-bind",
    "/",
    "/",
    ...command,
  ];
}

async function run(command: string[], env: Record<string, string> = {}) {
  return Bun.spawn(command, {
    env: { ...process.env, ...env },
    stdio: ["inherit", "inherit", "inherit"],
  }).exited;
}

/** Runs `bun test` with no network. `--with 27017` lets one local store through. */
export async function test(args: string[]) {
  const ports = args.flatMap((arg, index) =>
    args[index - 1] === "--with" ? [Number(arg)] : [],
  );
  const rest = args.filter(
    (arg, index) => arg !== "--with" && args[index - 1] !== "--with",
  );
  const inside = process.env[INSIDE];
  if (inside !== undefined) {
    if (process.platform !== "darwin")
      await Promise.all(
        ports.map(async (port) => relay(port, join(inside, String(port)))),
      );
    return run([process.execPath, "test", ...rest]);
  }
  const doors = await mkdtemp(join(tmpdir(), "jigo-"));
  try {
    await Promise.all(
      ports.map(async (port) => relay(join(doors, String(port)), port)),
    );
    return await run(
      block([
        process.execPath,
        import.meta.filename.replace(/test\.ts$/u, "cli.ts"),
        "test",
        ...args,
      ]),
      {
        [INSIDE]: doors,
      },
    );
  } finally {
    await rm(doors, { recursive: true });
  }
}
