import { defineMiddleware } from "hono/handler";

const SET_BY_STREAMS = "no-cache";

export const noStore = defineMiddleware(async (c, next) => {
  await next();
  const rule = c.res.headers.get("cache-control") ?? SET_BY_STREAMS;
  if (rule === SET_BY_STREAMS) {
    c.header("cache-control", "private, no-store");
  }
});
