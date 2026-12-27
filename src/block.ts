import { mkdtemp, rm } from "node:fs/promises";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

type Address = { path: string } | { host: string; port: number };

/** Passes one local port through a file, the only door in the block. */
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

/** Hides the network, and the folders where Docker and local databases listen on files. */
function closed(command: string[], folder: string) {
  if (process.platform === "darwin") {
    return ["sandbox-exec", "-p", MAC, ...command];
  }
  const system = "--unshare-net --die-with-parent --dev-bind / /".split(" ");
  const hidden = "--tmpfs /run --tmpfs /tmp".split(" ");
  const project = process.cwd();
  return [
    "bwrap",
    ...system,
    ...hidden,
    "--bind",
    folder,
    folder,
    "--bind",
    project,
    project,
    ...command,
  ];
}

const HELP =
  process.platform === "darwin"
    ? "Tests did not start: sandbox-exec, which closes the network for them, does not work on this Mac."
    : `Tests did not start, because the network cannot be closed for them. Do both:
  sudo apt-get install bubblewrap
  sudo sysctl --write kernel.apparmor_restrict_unprivileged_userns=0`;

/** Whether an address outside this machine answers. */
async function isOpen() {
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const socket = connect({ host: "1.1.1.1", port: 443, timeout: 1000 });
  socket.once("connect", () => resolve(true));
  socket.once("error", () => resolve(false));
  socket.once("timeout", () => resolve(false));
  const answer = await promise;
  socket.destroy();
  return answer;
}

/** Opens the doors from the inside, once it is sure that nothing else leads out. */
export async function openDoors(folder: string, ports: number[]) {
  if (await isOpen()) {
    throw new Error(HELP);
  }
  if (process.platform !== "darwin") {
    await Promise.all(
      ports.map(async (port) => relay(local(port), door(folder, port))),
    );
  }
}

/** Runs a command that reaches only this machine: its own ports, and the given ones. */
export async function runClosed(
  command: (folder: string) => string[],
  ports: number[],
  env: Record<string, string>,
) {
  const folder = await mkdtemp(path.join(tmpdir(), "jigo-"));
  try {
    const { exitCode } = await Bun.$`${closed(["true"], folder)}`
      .quiet()
      .nothrow();
    if (exitCode !== 0) {
      console.error(HELP);
      return 1;
    }
    await Promise.all(
      ports.map(async (port) => relay(door(folder, port), local(port))),
    );
    return await Bun.spawn(closed(command(folder), folder), {
      env,
      stdio: ["inherit", "inherit", "inherit"],
    }).exited;
  } finally {
    await rm(folder, { recursive: true });
  }
}
