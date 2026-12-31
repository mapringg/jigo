export const ERRORS = {
  invalid_request: { status: 400, message: "The request is invalid." },
  forbidden: { status: 403, message: "This is not allowed." },
  not_found: { status: 404, message: "The resource was not found." },
  conflict: { status: 409, message: "The data changed. Try again." },
  internal: { status: 500, message: "Something went wrong." },
  unavailable: { status: 503, message: "The service is unavailable." },
  upstream_error: { status: 502, message: "A service we use failed." },
  upstream_timeout: { status: 504, message: "A service we use was too slow." },
} as const;
