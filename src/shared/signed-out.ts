import type { QueryClient } from "@tanstack/react-query";

import { RequestError } from "#/lib/request-error.ts";
import { readStored, writeStored } from "#/lib/storage.browser.ts";

type Options = {
  readonly signInAddress: () => string | Promise<string>;
  readonly forget?: () => void;
};

const LEFT_AT = "left-signed-out-at";
const MOST_LEAVES = 3;
const WITHIN_MS = 60_000;

export const isSignedOut = (error: unknown) =>
  error instanceof RequestError && error.status === 401;

function mayLeave() {
  const now = Date.now();
  const lately = (readStored("session", LEFT_AT) ?? "")
    .split(" ")
    .filter((time) => Math.abs(now - Number(time)) < WITHIN_MS);
  return (
    lately.length < MOST_LEAVES &&
    writeStored("session", LEFT_AT, [...lately, now].join(" "))
  );
}

const placeOf = ({ origin, pathname }: URL | Location) => origin + pathname;

function leaver({ signInAddress, forget }: Options) {
  const { location } = globalThis;
  let isLeaving = false;
  const stay = () => {
    isLeaving = false;
  };
  globalThis.addEventListener("pageshow", (event: Event) => {
    if ("persisted" in event && event.persisted === true) {
      stay();
    }
  });
  const findAddress = async () => {
    try {
      return new URL(await signInAddress(), location.href);
    } catch (error) {
      stay();
      throw error;
    }
  };
  return async () => {
    if (isLeaving) {
      return;
    }
    isLeaving = true;
    const address = await findAddress();
    if (placeOf(address) === placeOf(location) || !mayLeave()) {
      stay();
      return;
    }
    try {
      forget?.();
    } finally {
      location.assign(address);
    }
  };
}

export function leaveWhenSignedOut(queryClient: QueryClient, options: Options) {
  if (!("document" in globalThis)) {
    return;
  }
  const leave = leaver(options);
  const look = (error: unknown) => {
    if (isSignedOut(error)) {
      void leave();
    }
  };
  queryClient.getQueryCache().subscribe((event) => {
    if (event.type === "added") {
      look(event.query.state.error);
    } else if (event.type === "updated" && event.action.type === "error") {
      look(event.action.error);
    } else if (event.type === "updated" && event.action.type === "setState") {
      look(event.action.state.error);
    }
  });
  queryClient.getMutationCache().subscribe((event) => {
    if (event.type === "updated" && event.action.type === "error") {
      look(event.action.error);
    }
  });
}
