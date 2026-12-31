import { createHash } from "node:crypto";

import type { Context } from "hono";

import { isRead, PERSON_HEADER } from "#/lib/api-limits.ts";
import { ApiError } from "#/lib/errors.ts";
import { log } from "#/lib/log.ts";
import { bearerToken } from "#/lib/other-sites.ts";
import { routeOf } from "#/lib/request-log.ts";

type Ids = readonly [string, ...string[]];

const CODE_LENGTH = 22;

export const personCode = (...ids: Ids) =>
  createHash("sha256")
    .update(JSON.stringify(ids))
    .digest("base64url")
    .slice(0, CODE_LENGTH);

export function checkPerson(c: Context, ...ids: Ids) {
  const { method } = c.req;
  if (bearerToken(c.req.header("authorization")) !== undefined) {
    return;
  }
  const code = personCode(...ids);
  const page = c.req.header(PERSON_HEADER);
  c.header(PERSON_HEADER, code);
  if (page !== undefined && page !== code) {
    throw new ApiError("conflict", {
      message: "This page belongs to someone who signed in earlier.",
    });
  }
  const isFromPage = c.req.header("sec-fetch-site") !== undefined;
  if (page === undefined && isFromPage && !isRead(method)) {
    log.warn("a change did not say whose page it comes from", {
      method,
      route: routeOf(c),
    });
  }
}
