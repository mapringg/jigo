import { z } from "zod/mini";

const refusalSchema = z.object({
  code: z.string(),
  message: z.string(),
  issues: z.optional(
    z.array(z.object({ path: z.string(), message: z.string() })),
  ),
  details: z.optional(z.record(z.string(), z.unknown())),
  requestId: z.optional(z.string()),
});

const answerSchema = z.object({ data: z.object({ error: refusalSchema }) });

type Refusal = z.infer<typeof refusalSchema>;

type Missing = "none" | "partial" | "unreadable";

type Options = {
  readonly answer?: Missing | undefined;
  readonly status?: number | undefined;
  readonly code?: string | undefined;
  readonly reason?: string | undefined;
  readonly issues?: Refusal["issues"];
  readonly details?: Refusal["details"];
  readonly requestId?: string | undefined;
  readonly mayRepeat?: boolean | undefined;
  readonly cause?: unknown;
};

const MESSAGES = new Map([
  ["upstream_error", "The API gave no answer that can be read"],
  ["upstream_timeout", "The API did not answer in time"],
]);

const CODES = new Map([
  [401, "unauthenticated"],
  [403, "forbidden"],
  [404, "not_found"],
  [409, "conflict"],
  [413, "too_large"],
  [429, "rate_limited"],
  [502, "upstream_error"],
  [503, "unavailable"],
  [504, "upstream_timeout"],
]);

const codeFor = (status = 500) =>
  CODES.get(status) ?? (status < 500 ? "invalid_request" : "internal");

function messageFor({ status, code = "" }: Options) {
  return status === undefined
    ? (MESSAGES.get(code) ?? "The request failed")
    : "The API refused the request";
}

const hidden = new WeakMap<object, Options>();

export class RequestError extends Error {
  public override name = "RequestError";
  public readonly isSafeToLog = true;
  public readonly status: number | undefined;
  public readonly code: string;
  public readonly mayRepeat: boolean;
  public readonly answer: Missing | undefined;

  public constructor(options: Options) {
    super(messageFor(options));
    hidden.set(this, options);
    this.status = options.status;
    this.code = options.code ?? codeFor(options.status);
    this.mayRepeat = options.mayRepeat ?? false;
    this.answer = options.answer;
  }

  public get reason() {
    return hidden.get(this)?.reason;
  }

  public get issues() {
    return hidden.get(this)?.issues;
  }

  public get details() {
    return hidden.get(this)?.details;
  }

  public get requestId() {
    return hidden.get(this)?.requestId;
  }

  public toJSON() {
    const { name, status, code, answer } = this;
    return { name, status, code, answer };
  }

  public [Symbol.for("nodejs.util.inspect.custom")]() {
    const { name, message, status, code, answer } = this;
    const facts = [status, code, answer].filter((fact) => fact !== undefined);
    return `${name}: ${message} (${facts.join(", ")})`;
  }

  public get isRefusal() {
    return this.status !== undefined && this.status >= 400 && this.status < 500;
  }
}

Object.defineProperty(RequestError.prototype, "cause", {
  get(this: object) {
    return hidden.get(this)?.cause;
  },
});

export function refusalFrom(
  status: number,
  body: unknown,
  { isRead, answer }: { isRead: boolean; answer: Missing | undefined },
) {
  const { data } = answerSchema.safeParse(body);
  const { message, ...refusal } = data?.data.error ?? { message: undefined };
  return new RequestError({
    ...refusal,
    answer,
    status,
    reason: message,
    mayRepeat: isRead && status >= 500 && status !== 504,
  });
}
