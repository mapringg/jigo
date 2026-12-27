/** Preloaded by `bun test`. It stops the run unless every address outside this machine is closed. */
import { connect } from "node:net";

const OUTSIDE = ["1.1.1.1", "8.8.8.8", "192.168.1.1"];

async function answers(host: string) {
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const socket = connect({ host, port: 443, timeout: 1000 });
  socket.once("connect", () => resolve(true));
  socket.once("error", () => resolve(false));
  socket.once("timeout", () => resolve(false));
  const isOpen = await promise;
  socket.destroy();
  return isOpen;
}

const open = await Promise.all(OUTSIDE.map(async (host) => answers(host)));

if (open.includes(true)) {
  console.error("Tests can reach real services here. Run them with: jigo test");
  process.exit(1);
}
