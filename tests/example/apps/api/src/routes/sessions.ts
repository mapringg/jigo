import { deleteCookie, setCookie } from "hono/cookie";

import { factory } from "#/factory.ts";
import { ApiError } from "#/lib/errors.ts";
import { sessionCookie, sessionCookieOptions } from "#/middleware/auth.ts";
import { deleteSession, findSession } from "#/repositories/sessions.ts";
import { createdSessionSchema, createSessionSchema, sessionSchema } from "#/schemas/sessions.ts";
import { identify, startSession } from "#/services/sessions.ts";

export const sessionsRoutes = factory
  .createApp()
  .post(
    "/",
    factory
      .defineHandler({
        json: createSessionSchema,
        response: createdSessionSchema,
      })(async (c, { json }) => {
        const user = await identify(json);
        const session = await startSession(user, c.var.auth);
        setCookie(c, sessionCookie, session.token, sessionCookieOptions(session.expiresAt));
        return session;
      })
      .respondWith((c, session) => c.json(session, 201)),
  )
  .get(
    "/current",
    factory.defineHandler({ response: sessionSchema })(async (c) => {
      const session = await findSession(c.var.auth.token);
      if (session === null) {
        throw new ApiError("unauthenticated");
      }
      return session;
    }),
  )
  .delete(
    "/current",
    factory.defineHandler(async (c) => {
      await deleteSession(c.var.auth.token);
      deleteCookie(c, sessionCookie, { path: "/" });
      return c.body(null, 204);
    }),
  );
