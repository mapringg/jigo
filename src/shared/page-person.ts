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
const LOGGED_OUT = "logged out";

const page: {
  code?: string | undefined;
  isLoggedOut?: boolean;
  isNextLeaveFree?: boolean;
  tabs?: BroadcastChannel;
  watch?: Watch;
} = {};

const tell = (to: { tabs?: BroadcastChannel }, message: string) =>
  to.tabs?.postMessage(message);

const noteLoggedOut = () =>
  Object.assign(page, { isLoggedOut: true, isNextLeaveFree: true });

export const personMeta = (code: string | undefined) =>
  code === undefined ? [] : [{ name: NAME, content: code }];

export const personInPage = () =>
  document.querySelector<HTMLMetaElement>(`meta[name="${NAME}"]`)?.content;

export function watchPerson(code: string | undefined, watch: Watch) {
  if (page.watch) {
    return;
  }
  Object.assign(page, { code, watch });
  if (code !== undefined) {
    const tabs = new BroadcastChannel(NAME);
    page.tabs = tabs;
    tabs.addEventListener("message", ({ data }) => {
      if (data === LOGGED_OUT) {
        noteLoggedOut();
        watch.leave(new RequestError({ status: 401 }));
      } else if (data !== code) {
        watch.askAgain();
      }
    });
    tell({ tabs }, code);
  }
}

export function tellLoggedOut() {
  noteLoggedOut();
  tell({ tabs: page.tabs ?? new BroadcastChannel(NAME) }, LOGGED_OUT);
}

export const isLoggedOut = () => page.isLoggedOut === true;

export const isFreeLeave = () =>
  page.isNextLeaveFree === true && delete page.isNextLeaveFree;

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
  { headers, body }: Response,
  cache = "no-store",
) {
  const code = headers.get(PERSON_HEADER);
  const isOther = code !== null && code !== page.code;
  if (page.watch && isOther && cache === "no-store") {
    const error = new RequestError({ status: 401, code: "other_person" });
    body?.cancel().catch(() => undefined);
    page.watch.leave(error);
    throw error;
  }
}
