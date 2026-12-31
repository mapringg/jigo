import type { Context } from "hono";
import { matchedRoutes } from "hono/route";

const BREAKS = /[\p{Cc}\p{Zl}\p{Zp}]/u;

const isListed = (path: string, routes: readonly string[]) =>
  !BREAKS.test(path) &&
  routes.some((route) =>
    route.endsWith("/*")
      ? `${path}/`.startsWith(route.slice(0, -1))
      : path === route,
  );

const isKnown = (c: Context) =>
  matchedRoutes(c).some(
    ({ method, path }) => method !== "ALL" || !path.endsWith("*"),
  );

export const needsSignIn = (c: Context, publicRoutes: readonly string[]) =>
  isKnown(c) && !isListed(c.req.path, publicRoutes);
