import { createSerializationAdapter } from "@tanstack/react-router";
import { createCsrfMiddleware } from "@tanstack/react-start";

import { matches } from "#/lib/api-limits.ts";
import { isOwnAddress } from "#/lib/own-address.ts";
import { RequestError } from "#/lib/request-error.ts";

type Options = { readonly haveOwnDoor?: readonly `/${string}`[] };

const READS = new Set(["GET", "HEAD"]);
const TO_API = "/api/*";

export function refuseOtherSites({ haveOwnDoor = [] }: Options = {}) {
  const doors = [TO_API, ...haveOwnDoor];
  const hasOwnDoor = ({ url }: Request) => {
    const { pathname } = new URL(url);
    const path = pathname.replace(/(?<=.)\/+$/u, "");
    return doors.some((door) => matches(path, door));
  };
  return createCsrfMiddleware({
    filter: ({ handlerType, request }) =>
      handlerType === "serverFn" ||
      !(READS.has(request.method) || hasOwnDoor(request)),
    origin: (origin, { request }) => isOwnAddress(origin, request),
  });
}

export const hideErrorDetails = createSerializationAdapter({
  key: "error",
  test: (value): value is Error => value instanceof Error,
  toSerializable: (error) =>
    error instanceof RequestError
      ? {
          status: error.status,
          code: error.code,
          mayRepeat: error.mayRepeat,
          answer: error.answer,
        }
      : null,
  fromSerializable: (refusal): Error =>
    refusal === null
      ? new Error("The server failed. Its log says why.")
      : new RequestError(refusal),
});
