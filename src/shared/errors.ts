import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { z } from "zod";

import { ERRORS } from "#/lib/error-codes.ts";
import { log } from "#/lib/log.ts";

export type ErrorCode = keyof typeof ERRORS;

type Known = { status: ContentfulStatusCode; message: string };

const known = (code: ErrorCode): Known => ERRORS[code];

const errorCodes = Object.keys(ERRORS).filter((key): key is ErrorCode =>
  Object.hasOwn(ERRORS, key),
);

const issueSchema = z.object({ path: z.string(), message: z.string() });

export type Issue = z.infer<typeof issueSchema>;

export const errorSchema = z.object({
  error: z.object({
    code: z.enum(errorCodes),
    message: z.string(),
    issues: z.array(issueSchema).optional(),
    details: z.record(z.string(), z.unknown()).optional(),
    requestId: z.string(),
  }),
});

type Options = {
  message?: string | undefined;
  issues?: readonly Issue[] | undefined;
  details?: Readonly<Record<string, unknown>> | undefined;
  headers?: Readonly<Record<string, string>> | undefined;
  cause?: unknown;
};

export class ApiError extends HTTPException {
  public override name = "ApiError";
  public readonly code: ErrorCode;
  public readonly issues: readonly Issue[] | undefined;
  public readonly details: Options["details"];
  public readonly headers: Readonly<Record<string, string>>;

  public constructor(code: ErrorCode, options: Options = {}) {
    const { status, message } = known(code);
    super(status, {
      message: options.message ?? message,
      cause: options.cause,
    });
    this.code = code;
    this.issues = options.issues;
    this.details = options.details;
    this.headers = options.headers ?? {};
  }
}

const pathPartSchema = z.union([
  z.string(),
  z.number(),
  z.object({ key: z.union([z.string(), z.number()]) }),
]);

const failedCheckSchema = z.object({
  issues: z.array(
    z.object({
      issues: z.array(
        z.object({
          path: z.array(pathPartSchema).default([]),
          message: z.string(),
        }),
      ),
    }),
  ),
});

function issuesOf(error: HTTPException) {
  const failed = failedCheckSchema.safeParse(error.cause);
  return failed.data?.issues
    .flatMap(({ issues }) => issues)
    .map(({ path, message }) => ({
      path: path
        .map((part) => (part instanceof Object ? part.key : part))
        .join("."),
      message,
    }));
}

export const codeForStatus = (status: number) =>
  errorCodes.find((code) => known(code).status === status) ??
  (status < 500 ? "invalid_request" : "internal");

export function toApiError(error: Error) {
  if (error instanceof ApiError) {
    return error;
  }
  if (error instanceof HTTPException) {
    return new ApiError(codeForStatus(error.status), {
      issues: issuesOf(error),
      cause: error,
    });
  }
  return new ApiError("internal", { cause: error });
}

export function onError(thrown: Error, c: Context) {
  const error = toApiError(thrown);
  const { code, message, issues, details, headers, status } = error;
  const requestId = c.get("requestId");
  c.set("errorCode", code);
  if (status >= 500 && error.cause !== undefined) {
    log.error("request failed", { requestId, issues, code, error: thrown });
  }
  const shown = {
    ...(issues !== undefined && status < 500 && { issues }),
    ...(details !== undefined && { details }),
  };
  return c.json(
    { error: { code, message, ...shown, requestId } },
    known(code).status,
    headers,
  );
}

export function onNotFound(c: Context) {
  return onError(new ApiError("not_found"), c);
}
