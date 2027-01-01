import { once } from "node:events";
import { createServer } from "node:http";

import { findLauncher, status } from "./launcher-script.ts";
import { isObject } from "./values.ts";

type DoorOptions = {
  readonly script?: string;
  readonly origin?: string;
  readonly port: number;
  readonly home?: string;
};

export async function serveDoor({
  script = findLauncher(),
  origin = "signedIn",
  port,
  home = "/",
}: DoorOptions) {
  const { ok, origins } = await status(script);
  const signedIn = isObject(origins) ? origins[origin] : undefined;
  if (typeof signedIn !== "string") {
    throw new TypeError(
      `The verify launcher is not up with a ${origin} origin`,
    );
  }
  if (ok !== true) {
    throw new Error(
      "The verify launcher is up, but something is wrong. Run its doctor command.",
    );
  }
  const door = createServer(({ url = "/" }, response) => {
    response.writeHead(307, {
      location: `${signedIn}${url === "/" ? home : url}`,
    });
    response.end();
  });
  door.listen(port, "127.0.0.1");
  await once(door, "listening");
}
