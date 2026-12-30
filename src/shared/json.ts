type Read<T> =
  | { readonly success: true; readonly data: T; readonly error?: undefined }
  | {
      readonly success: false;
      readonly data?: undefined;
      readonly error: unknown;
    };

type Schema<T> = {
  readonly parse: (value: unknown) => T;
  readonly safeParse: (value: unknown) => Read<T>;
};

export function parseJson<T>(schema: Pick<Schema<T>, "parse">, text: string) {
  const value: unknown = JSON.parse(text);
  return schema.parse(value);
}

export function safeParseJson<T>(
  schema: Pick<Schema<T>, "safeParse">,
  text: string,
): Read<T> {
  try {
    const value: unknown = JSON.parse(text);
    return schema.safeParse(value);
  } catch (error) {
    return { success: false, error };
  }
}

export function stringifyJson(
  value: unknown,
  replacer?: (key: string, value: unknown) => unknown,
  space?: number,
) {
  return JSON.stringify(value, replacer, space);
}
