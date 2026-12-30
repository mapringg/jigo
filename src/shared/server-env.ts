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
    Object.entries(process.env).filter(([, value = ""]) => value.trim() !== ""),
  );

function check<Env>(schema: z.ZodType<Env>, given: Record<string, unknown>) {
  try {
    return schema.safeParse(given);
  } catch {
    throw new Error(
      "A check of the settings failed. Its error is left out, because it can hold a secret.",
    );
  }
}

export function readEnv<Env>(schema: z.ZodType<Env>) {
  const given = filled();
  const { data, error } = check(schema, given);
  if (error) {
    const values = Object.values(given);
    const problems = error.issues.map(({ path, message }) => {
      const name = path.join(".");
      const showsValue = values.some(
        (value = "") => value.length > 3 && message.includes(value),
      );
      return showsValue ? name : `${name} (${message})`;
    });
    throw new Error(
      `These settings are missing or wrong: ${problems.join(", ")}`,
    );
  }
  return data;
}
