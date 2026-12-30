import { z } from "zod";

import { readEnv, serverEnv } from "#/lib/server-env.ts";

export const env = readEnv(
  z.object({
    ...serverEnv,
    DATABASE_PATH: z.string().default("notes.sqlite"),
  }),
);
