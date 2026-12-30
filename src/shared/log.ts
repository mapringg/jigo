type Level = "debug" | "info" | "warn" | "error";

type Fields = Readonly<Record<string, unknown>>;

type Extension = {
  fields?: () => Fields;
  listen?: (line: string) => void;
};

const ADDRESS = /:\/\/(?:[^\s"/?#]*@)?(?<host>[^\s"'<>/?#]+)[^\s"<>]*/gu;
const QUERY = /[?&#][^\s"<>?&#=]+=[^\s"<>&]*/gu;
const FRAME = /^\s*(?:at .+|[^\s@]*@\S+):\d+:\d+\)?$/u;
const WHOLE_ADDRESS = /^[a-z][\w+.-]*:\/\//iu;
const READABLE = new Set(["AbortError", "Error", "TimeoutError"]);
const MAY_QUOTE_DATA = ["code", "errno", "keyValue", "params"];
const SAFE_DETAILS = new Set([
  "code",
  "codeName",
  "constraint",
  "errno",
  "isRetryable",
  "status",
  "statusCode",
]);
const SHORT_WORD = /^[\w.:-]{1,80}$/u;
const LONGEST_CHAIN = 5;

const extension: Extension = {};

export function extendLog(more: Extension) {
  Object.assign(extension, more);
}

const mayQuoteData = (error: Error) =>
  !(error instanceof DOMException) &&
  MAY_QUOTE_DATA.some((name) => name in error);

const isReadable = (error: Error) =>
  ("isSafeToLog" in error && error.isSafeToLog === true) ||
  (READABLE.has(error.name) && !mayQuoteData(error));

function framesOf({ message, stack }: Error) {
  const text = typeof stack === "string" ? stack : "";
  const start = text.indexOf(message);
  return text
    .slice(start === -1 ? 0 : start + message.length)
    .split("\n")
    .filter((line) => FRAME.test(line))
    .join("\n")
    .trim();
}

const detailsOf = (error: Error) =>
  Object.fromEntries(
    Object.entries(error).filter(
      ([name, value]) =>
        SAFE_DETAILS.has(name) &&
        ["boolean", "number", "string"].includes(typeof value) &&
        SHORT_WORD.test(String(value)),
    ),
  );

export function describeError(error: unknown, depth = 1): Fields {
  if (!(error instanceof Error)) {
    return { type: typeof error };
  }
  return {
    type: typeof error.name === "string" ? error.name : "Error",
    ...(isReadable(error) && { message: error.message }),
    ...detailsOf(error),
    stack: framesOf(error),
    ...(error.cause !== undefined &&
      depth < LONGEST_CHAIN && {
        cause: describeError(error.cause, depth + 1),
      }),
  };
}

const describeErrors = (fields: Fields) =>
  Object.fromEntries(
    Object.entries(fields)
      .filter(([, value]) => typeof value !== "function")
      .map(([name, value]) => [
        name,
        value instanceof Error || (name === "error" && value !== undefined)
          ? describeError(value)
          : value,
      ]),
  );

function safeValue(this: object, name: string, value: unknown) {
  const original: unknown = Reflect.get(this, name);
  const error = [original, value].find((each) => each instanceof Error);
  if (error !== undefined) {
    return describeError(error);
  }
  if (typeof value !== "string") {
    return value;
  }
  if (WHOLE_ADDRESS.test(value) && URL.canParse(value)) {
    const { protocol, host } = new URL(value);
    return `${protocol}//${host}`;
  }
  return value.replace(ADDRESS, "://$<host>").replace(QUERY, "");
}

function textOf(level: Level, message: string, fields: Fields) {
  const always = { level, message, time: new Date().toISOString() };
  try {
    return JSON.stringify(
      { ...describeErrors({ ...extension.fields?.(), ...fields }), ...always },
      safeValue,
    );
  } catch {
    return JSON.stringify({ ...always, unreadable: true }, safeValue);
  }
}

function print(level: Level, text: string) {
  if (level === "error" || level === "warn") {
    console.error(text);
  } else {
    console.log(text);
  }
}

function works(run: () => void) {
  try {
    run();
    return true;
  } catch {
    return false;
  }
}

function write(level: Level, message: string, fields: Fields = {}) {
  const text = textOf(level, message, fields);
  works(() => print(level, text));
  if (!works(() => extension.listen?.(text))) {
    const lost = textOf("error", "A log line was not passed on", {});
    works(() => print("error", lost));
  }
}

export const log = {
  debug: (message: string, fields?: Fields) => write("debug", message, fields),
  info: (message: string, fields?: Fields) => write("info", message, fields),
  warn: (message: string, fields?: Fields) => write("warn", message, fields),
  error: (message: string, fields?: Fields) => write("error", message, fields),
};
