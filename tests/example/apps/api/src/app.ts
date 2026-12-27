import { factory } from "#/factory.ts";
import { onError, onNotFound } from "#/lib/errors.ts";
import { authenticate } from "#/middleware/auth.ts";
import { limitBody } from "#/middleware/body-limit.ts";
import { csrf } from "#/middleware/csrf.ts";
import { jsonOnly } from "#/middleware/json-only.ts";
import { accessLog, requestId } from "#/middleware/request-id.ts";
import { notesRoutes } from "#/routes/notes.ts";
import { sessionsRoutes } from "#/routes/sessions.ts";

export const app = factory
  .createApp()
  .use(requestId)
  .use(accessLog)
  .use(limitBody)
  .use(csrf)
  .use(authenticate)
  .use(jsonOnly)
  .get(
    "/health",
    factory.defineHandler((c) => c.text("ok", 200)),
  )
  .route("/api/sessions", sessionsRoutes)
  .route("/api/notes", notesRoutes)
  .onError(onError)
  .notFound(onNotFound);

export type AppType = typeof app;
