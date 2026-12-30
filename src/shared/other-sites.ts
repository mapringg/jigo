import type { Context } from "hono";
import { csrf } from "hono/csrf";
import { defineMiddleware } from "hono/handler";

import { ApiError } from "#/lib/errors.ts";

type AllowedOrigin =
  readonly string[] | ((origin: string, c: Context) => boolean);

const BEARER = /^Bearer +(?<token>\S+)$/iu;
const READS = new Set(["GET", "HEAD", "OPTIONS"]);

export const bearerToken = (header: string | undefined) =>
  BEARER.exec(header ?? "")?.groups?.token;

const isOwnProgram = ({ req }: Context) =>
  bearerToken(req.header("authorization")) !== undefined &&
  (req.header("origin") === undefined || req.header("cookie") === undefined);

const isEmptyFromProgram = ({ req }: Context) =>
  ["origin", "sec-fetch-site", "content-type"].every(
    (name) => req.header(name) === undefined,
  );

export function refuseOtherSites(allowed: AllowedOrigin) {
  const isAllowed = (origin: string, c: Context) =>
    typeof allowed === "function"
      ? allowed(origin, c)
      : allowed.includes(origin);
  const checkForm = csrf({ origin: isAllowed });
  const isForeign = (c: Context) => {
    const origin = c.req.header("origin");
    const site = c.req.header("sec-fetch-site");
    if (READS.has(c.req.method) || site === "same-origin") {
      return false;
    }
    return origin === undefined ? site === "cross-site" : !isAllowed(origin, c);
  };
  return defineMiddleware(async (c, next) => {
    if (isOwnProgram(c) || isEmptyFromProgram(c)) {
      return next();
    }
    if (isForeign(c)) {
      throw new ApiError("forbidden");
    }
    return checkForm(c, next);
  });
}
