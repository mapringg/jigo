import { createHash } from "node:crypto";

import type { Context } from "hono";

import { isRead, PERSON_HEADER } from "#/lib/api-limits.ts";
import { ApiError } from "#/lib/errors.ts";
import { bearerToken } from "#/lib/other-sites.ts";

type Ids = readonly [string, ...string[]];

const CODE_LENGTH = 22;

export const personCode = (...ids: Ids) =>
  createHash("sha256")
    .update(JSON.stringify(ids))
    .digest("base64url")
    .slice(0, CODE_LENGTH);

export function checkPerson(c: Context, ...ids: Ids) {
  if (bearerToken(c.req.header("authorization")) !== undefined) {
    return;
  }
  const code = personCode(...ids);
  const page = c.req.header(PERSON_HEADER);
  c.res.headers.set(PERSON_HEADER, code);
  if (page !== undefined && page !== code) {
    throw new ApiError("conflict", { message: "Someone else signed in." });
  }
  const mode = c.req.header("sec-fetch-mode") ?? "navigate";
  if (page === undefined && mode !== "navigate" && !isRead(c.req.method)) {
    throw new ApiError("forbidden", { message: "Load this page again." });
  }
}
