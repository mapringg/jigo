import { createSerializationAdapter } from "@tanstack/react-router";
import { createCsrfMiddleware } from "@tanstack/react-start";

import { isOwnAddress } from "#/lib/own-address.ts";
import { RequestError } from "#/lib/request-error.ts";

type Options = { readonly haveOwnDoor?: readonly `/${string}`[] };

const READS = new Set(["GET", "HEAD"]);
const TO_API = "/api/*";

const partsOf = (pathname: string) =>
  pathname.replace(/(?<=.)\/$/u, "").split("/");

const partsOfDoor = (door: string) =>
  partsOf(new URL(decodeURI(door), "http://localhost").pathname);

function leadsTo(door: readonly string[], parts: readonly string[]) {
  const isOpen = door.at(-1) === "*";
  const named = isOpen ? door.slice(0, -1) : door;
  return (
    (isOpen ? parts.length >= named.length : parts.length === named.length) &&
    named.every((part, index) => part === "*" || part === parts[index]) &&
    parts.every((part, index) => part !== "" || named[index] === "")
  );
}

export function refuseOtherSites({ haveOwnDoor = [] }: Options = {}) {
  const doors = [TO_API, ...haveOwnDoor].map((door) => partsOfDoor(door));
  const hasOwnDoor = (pathname: string) =>
    doors.some((door) => leadsTo(door, partsOf(pathname)));
  return createCsrfMiddleware({
    filter: ({ handlerType, request, pathname }) =>
      handlerType === "serverFn" ||
      !(READS.has(request.method) || hasOwnDoor(pathname)),
    origin: (origin, { request }) => isOwnAddress(origin, request),
  });
}

const PLAIN_ID = /^[\w-]{1,64}$/u;

function digestOf(error: Error) {
  const digest = "digest" in error ? error.digest : undefined;
  return typeof digest === "string" && PLAIN_ID.test(digest) ? { digest } : {};
}

export const hideErrorDetails = createSerializationAdapter({
  key: "error",
  test: (value): value is Error => value instanceof Error,
  toSerializable: (error) => ({
    ...digestOf(error),
    request:
      error instanceof RequestError
        ? {
            status: error.status,
            code: error.code,
            mayRepeat: error.mayRepeat,
            answer: error.answer,
          }
        : null,
  }),
  fromSerializable: ({ request, ...id }): Error =>
    Object.assign(
      request === null
        ? new Error("The server failed. Its log says why.")
        : new RequestError(request),
      id,
    ),
});
