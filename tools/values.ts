export const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export const codeOf = (error: unknown) =>
  isObject(error) ? error.code : undefined;

export const messageOf = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

export function textOf(value: unknown) {
  const isText = typeof value === "string" || typeof value === "number";
  return isText || value instanceof Uint8Array
    ? Buffer.from(isText ? String(value) : value).toString()
    : "";
}

export const BUN = "bun" in process.versions ? process.execPath : "bun";

export const HERE = "localhost,.localhost,127.0.0.1,[::1]";
