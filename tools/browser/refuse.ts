import { createServer } from "node:net";

import { isObject } from "../values.ts";

const HOSTNAME = 3;

export const NOBODY = "nobody.invalid";
export const asked = new Set<string>();
export const isNobody = (address: string) => address.startsWith(`${NOBODY}:`);

function addressIn(request: Buffer) {
  if (request.at(3) !== HOSTNAME) {
    return "an address outside";
  }
  const end = 5 + (request.at(4) ?? 0);
  return `${request.toString("latin1", 5, end)}:${request.readUInt16BE(end)}`;
}

export function note(address: string) {
  if (asked.has(address)) {
    return;
  }
  asked.add(address);
  if (!isNobody(address)) {
    console.error(
      `Stopped a request to ${address}. A browser test never leaves this computer. Answer the address in the test with browser.route(...), or keep the file in the app. If the server sends the page there with a redirect, set a local address in the launcher.`,
    );
  }
}

export function startRefusing() {
  const server = createServer((socket) => {
    socket.on("error", () => socket.destroy());
    socket.once("data", () => {
      socket.once("data", (request) => {
        note(addressIn(Buffer.from(request)));
        socket.end(Uint8Array.of(5, 2, 0, 1, 0, 0, 0, 0, 0, 0));
      });
      socket.write(Uint8Array.of(5, 0));
    });
  });
  server.listen(0, "127.0.0.1").unref();
  const address: unknown = server.address();
  if (!isObject(address)) {
    throw new Error("Run browser tests with Bun: bunx --bun e2e run.");
  }
  return `127.0.0.1:${Number(address.port)}`;
}
