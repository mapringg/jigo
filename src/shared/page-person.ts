import { PERSON_HEADER } from "#/lib/api-limits.ts";
import {
  LOGGED_OUT,
  LOGGED_OUT_COOKIE,
  neverComeBack,
  noteLogOut,
  openChannel,
  takeChannel,
  WAY_BACK_MS,
} from "#/lib/never-kept.ts";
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
  logOut?: RequestError;
  isNextLeaveFree?: boolean;
  turn: object;
  tabs?: BroadcastChannel | undefined;
  watch?: Watch;
} = { turn: {} };

const tell = (to: { tabs: BroadcastChannel | undefined }, message: string) =>
  to.tabs?.postMessage(message);

export const noteTurn = () => {
  page.turn = {};
};

function noteLoggedOut() {
  noteTurn();
  const logOut = new RequestError({ status: 401 });
  Object.assign(page, { logOut, isNextLeaveFree: true });
  return logOut;
}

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
    const tabs = takeChannel();
    page.tabs = tabs;
    tabs?.addEventListener("message", ({ data }) => {
      if (String(data).startsWith(LOGGED_OUT)) {
        watch.leave(noteLoggedOut());
      } else if (data !== code) {
        watch.askAgain();
      }
    });
    tell({ tabs }, code);
  }
}

export function tellLoggedOut() {
  noteLoggedOut();
  const message = noteLogOut();
  tell({ tabs: page.tabs ?? openChannel() }, message);
}

const isReloaded = () =>
  performance
    .getEntriesByType("navigation")
    .some((load) => "type" in load && load.type === "reload");

export function wasSentAwayByLogOut() {
  if (neverComeBack().asksNothing) {
    return false;
  }
  const [at, before] =
    readStored("session", LOGGED_OUT_COOKIE)?.split(" ") ?? [];
  removeStored("session", LOGGED_OUT_COOKIE);
  const isOld = Math.abs(Date.now() - Number(at)) > WAY_BACK_MS;
  if (
    before === undefined ||
    isOld ||
    page.code !== undefined ||
    !isReloaded()
  ) {
    return false;
  }
  noteLoggedOut();
  return before !== globalThis.location.href;
}

export const wasMadeForPerson = () => page.code !== undefined;

export const isLoggedOut = () => page.logOut !== undefined;

export const signedOutError = () =>
  page.logOut ?? new RequestError({ status: 401 });

export const isLogOut = (error: unknown) => error === page.logOut;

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

export function refuserOfNow() {
  const { turn } = page;
  return ({ headers, body }: Response, cache = "no-store") => {
    const code = headers.get(PERSON_HEADER);
    if (code === null || cache !== "no-store") {
      return;
    }
    const isLate = turn !== page.turn;
    if (code === page.code) {
      if (!isLate) {
        delete page.logOut;
        delete page.isNextLeaveFree;
      }
    } else if (page.watch) {
      const error = new RequestError({ status: 401, code: "other_person" });
      body?.cancel().catch(() => undefined);
      if (!isLate) {
        page.watch.leave(error);
      }
      throw error;
    }
  };
}
