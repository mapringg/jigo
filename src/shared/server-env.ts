import { z } from "zod";

export const serverEnv = {
  NODE_ENV: z.enum(["development", "test", "production"]).default("production"),
  HOST: z.string().default(""),
  PORT: z.coerce.number().int().min(0).max(65_535).default(4000),
  SHUTDOWN_TIMEOUT_MS: z.coerce
    .number()
    .int()
    .positive()
    .max(600_000)
    .default(20_000),
};

const filled = () =>
  Object.fromEntries(
    Object.entries(process.env).flatMap(([name, value = ""]) =>
      value.trim() === "" ? [] : [[name, value.trim()] as const],
    ),
  );

export function readEnv<Env>(schema: z.ZodType<Env>) {
  const { data, error } = schema.safeParse(filled());
  if (error) {
    const problems = error.issues.map(
      ({ path, message }) => `${path.join(".")} (${message})`,
    );
    throw new Error(
      `These settings are missing or wrong: ${problems.join(", ")}`,
    );
  }
  return data;
}
