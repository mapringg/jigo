import { z } from "zod/mini";

const refusalSchema = z.object({
  code: z.string(),
  message: z.string(),
  issues: z.optional(
    z.array(z.object({ path: z.string(), message: z.string() })),
  ),
  details: z.optional(z.record(z.string(), z.unknown())),
  requestId: z.optional(z.string()),
  answer: z.optional(z.unknown()),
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

export class RequestError extends Error {
  public override name = "RequestError";
  public readonly isSafeToLog = true;
  public readonly status: number | undefined;
  public readonly code: string;
  public readonly reason: string | undefined;
  public readonly issues: Refusal["issues"];
  public readonly details: Refusal["details"];
  public readonly requestId: string | undefined;
  public readonly mayRepeat: boolean;
  public readonly answer: Missing | undefined;

  public constructor(options: Options) {
    super(messageFor(options), { cause: options.cause });
    this.status = options.status;
    this.code = options.code ?? codeFor(options.status);
    this.reason = options.reason;
    this.issues = options.issues;
    this.details = options.details;
    this.requestId = options.requestId;
    this.mayRepeat = options.mayRepeat ?? false;
    this.answer = options.answer;
  }

  public get isRefusal() {
    return this.status !== undefined && this.status >= 400 && this.status < 500;
  }
}

export function refusalFrom(
  status: number,
  answer: unknown,
  { isRead, isCut }: { isRead: boolean; isCut: boolean },
) {
  const { data } = answerSchema.safeParse(answer);
  const {
    message,
    answer: said,
    ...refusal
  } = data?.data.error ?? {
    message: undefined,
    answer: undefined,
  };
  const marked = said === "none" ? said : undefined;
  return new RequestError({
    ...refusal,
    answer: isCut ? "partial" : marked,
    status,
    reason: message,
    mayRepeat: isRead && status >= 500 && status !== 504,
  });
}
