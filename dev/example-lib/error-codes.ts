export const ERRORS = {
  invalid_request: { status: 400, message: "The request is invalid." },
  not_found: { status: 404, message: "The resource was not found." },
  internal: { status: 500, message: "Something went wrong." },
  unavailable: { status: 503, message: "The service is unavailable." },
} as const;
