import { env } from "#/env.ts";
import { ApiError } from "#/lib/errors.ts";
import { verifyLineIdToken } from "#/repositories/line.ts";
import { createSession, findSession } from "#/repositories/sessions.ts";
import type { CreateSessionInput, SessionUser } from "#/schemas/sessions.ts";

export async function identify(input: CreateSessionInput) {
  if (input.provider === "line") {
    const identity = await verifyLineIdToken(input.idToken);
    return {
      id: `line:${identity.sub}`,
      name: identity.name,
    } satisfies SessionUser;
  }
  if (env.NODE_ENV === "production") {
    throw new ApiError("forbidden");
  }
  return {
    id: `demo:${input.name.toLowerCase()}`,
    name: input.name,
  } satisfies SessionUser;
}

export async function startSession(user: SessionUser, current?: { token: string; user: SessionUser }) {
  if (current?.user.id === user.id) {
    const session = await findSession(current.token);
    if (session !== null) {
      return { ...session, token: current.token };
    }
  }
  return createSession(user);
}
