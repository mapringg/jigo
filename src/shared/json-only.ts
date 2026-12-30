import { defineMiddleware } from "hono/handler";
import { matchedRoutes } from "hono/route";
import type { RouterRoute } from "hono/types";
import { findTargetHandler } from "hono/utils/handler";

import { ApiError } from "#/lib/errors.ts";

const JSON_TYPE = /^application\/(?:[\w.-]+\+)?json$/u;

function checksOf(routes: RouterRoute[]) {
  const final = routes
    .map(({ handler }) => findTargetHandler(handler))
    .find(({ length }) => length === 1);
  return final && "validations" in final && final.validations instanceof Object
    ? final.validations
    : {};
}

async function hasBytes(
  reader: Pick<ReadableStreamDefaultReader<Uint8Array>, "read">,
): Promise<boolean> {
  const { done, value } = await reader.read();
  return !done && (value.length > 0 || hasBytes(reader));
}

async function hasBody(request: Request) {
  const reader = request.clone().body?.getReader();
  return reader !== undefined && hasBytes(reader).catch(() => true);
}

export const jsonOnly = defineMiddleware(async (c, next) => {
  const checks = checksOf(matchedRoutes(c));
  const [type = ""] = (c.req.header("content-type") ?? "").split(";");
  const isIgnored =
    "json" in checks && !JSON_TYPE.test(type.trim().toLowerCase());
  if (isIgnored && (await hasBody(c.req.raw))) {
    throw new ApiError("invalid_request");
  }
  await next();
});
