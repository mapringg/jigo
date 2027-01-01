import { defineMiddleware } from "hono/handler";

export const noStore = defineMiddleware(async (c, next) => {
  await next();
  if (!c.res.headers.has("cache-control")) {
    c.header("cache-control", "private, no-store");
  }
});
