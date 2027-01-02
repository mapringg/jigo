import { mkdirSync } from "node:fs";
import { userInfo } from "node:os";
import path from "node:path";

import type { Answers } from "../launcher/types.ts";
import { codeOf } from "../values.ts";
import { setting } from "./local-server.ts";

export const PASS = "x-door-pass";

export function socketOf(port: string) {
  const folder = path.join(userInfo().homedir, ".cache/jigo/doors");
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  return path.join(folder, `${port}.sock`);
}

async function send(request: Request, more: { unix?: string } = {}) {
  const { origin } = new URL(request.url);
  const address = setting("API_URL") + request.url.slice(origin.length);
  const sent = new Request(address, request);
  sent.headers.delete("host");
  sent.headers.delete(PASS);
  const as = { redirect: "manual", decompress: false, timeout: false } as const;
  return fetch(sent, { ...as, ...more });
}

const broken = (error: unknown) =>
  new Response(new ReadableStream({ start: (body) => body.error(error) }));

const orForward = (error: unknown) =>
  codeOf(error) === "ECONNRESET" ? broken(error) : undefined;

const forward = async (request: Request) => send(request).catch(broken);

async function read(request: Request) {
  if (!request.headers.has(PASS)) {
    const unix = socketOf(setting("PORT"));
    const claimed = await send(request, { unix }).catch(orForward);
    if (claimed?.headers.has(PASS) === false) {
      return claimed;
    }
  }
  return forward(request);
}

export const answers: Answers = {
  "GET /*": read,
  "HEAD /*": forward,
  "POST /*": forward,
  "PUT /*": forward,
  "PATCH /*": forward,
  "DELETE /*": forward,
  "OPTIONS /*": forward,
};
