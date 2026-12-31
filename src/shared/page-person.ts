import { PERSON_HEADER } from "#/lib/api-limits.ts";
import { RequestError } from "#/lib/request-error.ts";
import {
  readStored,
  removeStored,
  writeStored,
} from "#/lib/storage.browser.ts";
import { untilStopped } from "#/lib/timer.ts";

type Watch = {
  readonly rendered: () => string | undefined;
  readonly askAgain: () => void;
  readonly leave: (error: RequestError) => void;
};

const NAME = "page-person";

type Send = (input: RequestInfo | URL, init: RequestInit) => Promise<Response>;

const page: {
  code?: string;
  watch?: Watch;
  tabs?: BroadcastChannel;
  reads?: Promise<unknown>;
} = {};

export function learnPerson(code = page.watch?.rendered()) {
  if (page.code === undefined && code !== undefined) {
    page.code = code;
    page.tabs?.postMessage(code);
  }
  if ((page.watch?.rendered() ?? page.code) !== page.code) {
    page.code = "several";
    page.watch?.leave(new RequestError({ code: "other_person" }));
  }
}

export function watchPerson(watch: Watch) {
  page.watch = watch;
  page.tabs = new BroadcastChannel(NAME);
  page.tabs.addEventListener("message", ({ data }) => {
    if (page.code !== undefined && data !== page.code) {
      watch.askAgain();
    }
  });
}

export const isOtherPerson = (error: unknown) =>
  error instanceof RequestError && error.code === "other_person";

export const noteLeft = () => writeStored("session", NAME, "left");

export const wasLoadedForOtherPerson = () =>
  readStored("session", NAME) !== null && removeStored("session", NAME);

function withPerson(input: RequestInfo | URL, init: RequestInit) {
  const { code } = page;
  const { url, headers: own } =
    input instanceof Request ? input : { url: input, headers: undefined };
  if (
    code === undefined ||
    new URL(url, globalThis.location.href).origin !== globalThis.location.origin
  ) {
    return init;
  }
  const headers = new Headers(init.headers ?? own);
  headers.set(PERSON_HEADER, code);
  return { ...init, headers };
}

function refuseOtherPerson(answer: Response, isReading: boolean) {
  const { headers, status, body } = answer;
  const code = headers.get(PERSON_HEADER);
  if (page.watch === undefined || code === null) {
    return;
  }
  if (!isReading && status === 403) {
    page.code ??= "unknown";
  }
  learnPerson(code);
  if (page.code !== code) {
    const error = new RequestError({ status, code: "other_person" });
    body?.cancel().catch(() => undefined);
    page.watch.leave(error);
    throw error;
  }
}

const isUnnamed = ({ status, headers }: Response) =>
  page.watch !== undefined && status === 403 && headers.has(PERSON_HEADER);

export async function sendAsPerson(
  send: Send,
  isReading: boolean,
  ...[input, init]: Parameters<Send>
) {
  const ask = async (asked: RequestInit) => {
    const answer = await send(input, asked);
    if (asked.cache === "no-store") {
      refuseOtherPerson(answer, isReading);
    }
    return answer;
  };
  if (isReading) {
    const answer = ask(init);
    if (page.watch !== undefined && page.code === undefined) {
      page.reads = Promise.allSettled([page.reads, answer]).then(
        () => undefined,
      );
    }
    return answer;
  }
  learnPerson();
  if (page.code === undefined) {
    const first = await send(
      input instanceof Request ? input.clone() : input,
      init,
    );
    if (!isUnnamed(first)) {
      return first;
    }
    first.body?.cancel().catch(() => undefined);
    await untilStopped(async () => page.reads, init.signal);
  }
  return ask(withPerson(input, init));
}
