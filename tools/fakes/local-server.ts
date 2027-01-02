import net from "node:net";
import { pathToFileURL } from "node:url";

import { isObject } from "../values.ts";

export const HOST = "127.0.0.1";

const IPV6 = "::1";

export async function hostOf(port: number) {
  const { promise, resolve } = Promise.withResolvers<string>();
  const socket = net.connect(port, IPV6, () => resolve(IPV6));
  socket.on("error", () => resolve(HOST));
  const host = await promise;
  socket.destroy();
  return host;
}

export function setting(name: string): string {
  const { [name]: value = "" } = process.env;
  if (value === "") {
    throw new Error(`Start this from the launcher, which sets ${name}.`);
  }
  return value;
}

export async function exportOf(file: string, name: string): Promise<unknown> {
  const found: unknown = await import(pathToFileURL(file).href);
  if (!isObject(found) || found[name] === undefined) {
    throw new Error(`${file} exports no ${name}.`);
  }
  return found[name];
}
