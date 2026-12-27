import { mkdtemp, rm } from "node:fs/promises";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { pipeline } from "node:stream";

import { areHidden, masks, realSettings } from "./hide.ts";

type Address = { path: string } | { host: string; port: number };

const ignore = () => undefined;

/** Passes one local port through a file, the only door in the block. */
async function relay(from: Address, to: Address) {
  // Each side may finish first, so that the end of a large answer is not cut off.
  const whole = { allowHalfOpen: true, noDelay: true };
  const server = createServer(whole, (socket) => {
    const other = connect({ ...to, ...whole });
    pipeline(socket, other, ignore);
    pipeline(other, socket, ignore);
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

/** Closes the network, and hides .env files and the folders where Docker and local databases listen on files. */
async function closed(command: string[], folder: string, files: string[]) {
  const system =
    "--unshare-net --die-with-parent --dev-bind / / --tmpfs /run --tmpfs /tmp";
  const own = [folder, process.cwd()].flatMap((item) => ["--bind", item, item]);
  return [
    "bwrap",
    ...system.split(" "),
    ...own,
    ...(await masks(files, folder)),
    ...command,
  ];
}

const HELP = `Tests did not start, because the network and your .env files cannot be closed off from them.
${
  process.platform === "linux"
    ? `This does not work inside another sandbox. Outside one, do both:
  sudo apt-get install bubblewrap
  sudo sysctl --write kernel.apparmor_restrict_unprivileged_userns=0`
    : "This works only on Linux. Run the tests there, or in CI. jigo check and jigo fix work here."
}`;

/** Whether the bait answers: a port that jigo opened outside, and that no closed network can reach. */
async function isOpen(bait: number) {
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const socket = connect(local(bait));
  socket.once("connect", () => resolve(true));
  socket.once("error", () => resolve(false));
  const answer = await promise;
  socket.destroy();
  return answer;
}

/** Opens the doors from the inside, once it is sure that nothing else leads out and no real setting is there. */
export async function openDoors(folder: string, bait: number, ports: number[]) {
  if ((await isOpen(bait)) || !(await areHidden())) {
    console.error(HELP);
    process.exit(1);
  }
  await Promise.all(
    ports.map(async (port) => relay(local(port), door(folder, port))),
  );
}

async function works(command: string[]) {
  const { exitCode } = await Bun.$`${command}`.quiet().nothrow();
  return exitCode === 0;
}

/** Runs a command that reaches only this machine: its own ports, and the given ones. */
export async function runClosed(
  command: (folder: string, bait: number) => string[],
  ports: number[],
  env: Record<string, string>,
) {
  const files = await realSettings();
  const folder = await mkdtemp(path.join(tmpdir(), "jigo-"));
  using bait = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: { data: () => undefined },
  });
  try {
    if (!(await works(await closed(["true"], folder, files)))) {
      console.error(HELP);
      return 1;
    }
    await Promise.all(
      ports.map(async (port) => relay(door(folder, port), local(port))),
    );
    return await Bun.spawn(
      await closed(command(folder, bait.port), folder, files),
      {
        env,
        stdio: ["inherit", "inherit", "inherit"],
      },
    ).exited;
  } finally {
    await rm(folder, { recursive: true });
  }
}
