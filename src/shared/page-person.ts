import { PERSON_HEADER } from "#/lib/api-limits.ts";
import { RequestError } from "#/lib/request-error.ts";
import {
  readStored,
  removeStored,
  writeStored,
} from "#/lib/storage.browser.ts";

type Watch = {
  readonly askAgain: () => void;
  readonly leave: (error: RequestError) => void;
};

const NAME = "page-person";

const page: {
  code?: string | undefined;
  watch?: Watch;
  tabs?: BroadcastChannel;
} = {};

type Drawn = { match: { context: { person?: string | undefined } } };

export const personHead = ({ match: { context } }: Drawn) => ({
  meta:
    context.person === undefined
      ? []
      : [{ name: NAME, content: context.person }],
});

export const personInPage = () =>
  document.querySelector<HTMLMetaElement>(`meta[name="${NAME}"]`)?.content;

export function watchPerson(code: string | undefined, watch: Watch) {
  const tabs = new BroadcastChannel(NAME);
  Object.assign(page, { code, watch, tabs });
  tabs.addEventListener("message", ({ data }) => {
    if (data !== code) {
      watch.askAgain();
    }
  });
  if (code !== undefined) {
    page.tabs?.postMessage(code);
  }
}

export const isOtherPerson = (error: unknown) =>
  error instanceof RequestError && error.code === "other_person";

export const noteLeft = () => writeStored("session", NAME, "left");

export const wasLoadedForOtherPerson = () =>
  readStored("session", NAME) !== null && removeStored("session", NAME);

export function withPerson(input: RequestInfo | URL, init: RequestInit) {
  const { url, headers: own } =
    input instanceof Request ? input : { url: input, headers: undefined };
  if (
    page.code === undefined ||
    new URL(url, globalThis.location.href).origin !== globalThis.location.origin
  ) {
    return init;
  }
  const headers = new Headers(init.headers ?? own);
  headers.set(PERSON_HEADER, page.code);
  return { ...init, headers };
}

export function refuseOtherPerson(
  { headers, status, body }: Response,
  isReading: boolean,
  cache = "no-store",
) {
  const code = headers.get(PERSON_HEADER);
  const isOwn =
    page.code === undefined ? isReading || status !== 403 : code === page.code;
  if (page.watch && code !== null && !isOwn && cache === "no-store") {
    const error = new RequestError({ status, code: "other_person" });
    body?.cancel().catch(() => undefined);
    page.watch.leave(error);
    throw error;
  }
}
