import type { Context } from "hono";
import { defineMiddleware } from "hono/handler";
import { requestId as honoRequestId } from "hono/request-id";
import { matchedRoutes } from "hono/route";

import { log } from "#/lib/log.ts";

export const requestId = honoRequestId({ headerName: "" });

export function routeOf(c: Context) {
  const routes = matchedRoutes(c);
  const route =
    routes.findLast(({ method }) => method !== "ALL") ??
    routes.findLast(({ path }) => !["*", "/*"].includes(path));
  return route?.path ?? "unknown";
}

export const accessLog = defineMiddleware(async (c, next) => {
  const started = performance.now();
  await next();
  if (c.req.path === "/health") {
    return;
  }
  log.info("request", {
    requestId: c.var.requestId,
    method: c.req.method,
    route: routeOf(c),
    status: c.res.status,
    code: c.var.errorCode,
    durationMs: Math.round(performance.now() - started),
  });
});
