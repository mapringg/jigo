import { createFactory } from "hono/factory";

import type { SessionUser } from "#/schemas/sessions.ts";

export type Auth = {
  token: string;
  user: SessionUser;
};

export type AppEnv = {
  Variables: {
    requestId: string;
    auth: Auth;
  };
};

export const factory = createFactory<AppEnv>();
