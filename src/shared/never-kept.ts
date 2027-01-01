export const LEFT_COOKIE = "left-this-page";
export const LOGGED_OUT_COOKIE = "logged-out-at";
export const TABS = "page-person";
export const LOGGED_OUT = "logged out";
export const WAY_BACK_MS = 60_000;

export const HIDDEN =
  "*, ::before, ::after, ::backdrop { visibility: hidden !important; transition: none !important; }";

type Kept = {
  asksNothing: boolean;
  channel?: BroadcastChannel;
  handOver: () => void;
};

declare global {
  var jigoPage: Kept | undefined;
}

type Names = {
  readonly left: string;
  readonly loggedOut: string;
  readonly tabs: string;
  readonly message: string;
  readonly lasts: number;
  readonly hidden: string;
};

const NAMES: Names = {
  left: LEFT_COOKIE,
  loggedOut: LOGGED_OUT_COOKIE,
  tabs: TABS,
  message: LOGGED_OUT,
  lasts: WAY_BACK_MS,
  hidden: HIDDEN,
};

function neverKeep({ left, loggedOut, tabs, message, lasts, hidden }: Names) {
  if (globalThis.jigoPage) {
    return globalThis.jigoPage;
  }
  const [load] = performance.getEntriesByType("navigation");
  const openedAt = Date.now() - performance.now();
  const askedAt =
    openedAt + (load && "fetchStart" in load ? Number(load.fetchStart) : 0);
  const isBroken =
    load !== undefined &&
    "responseStatus" in load &&
    Number(load.responseStatus) >= 500;
  const page: Kept = {
    asksNothing: false,
    handOver: () => undefined,
  };
  globalThis.jigoPage = page;
  const sheet = new CSSStyleSheet();
  sheet.insertRule(hidden);
  const hide = () => {
    if (!document.adoptedStyleSheets.includes(sheet)) {
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    }
  };
  const loadAnew = () => {
    hide();
    globalThis.fetch = Object.assign(
      async () => Promise.race<never>([]),
      globalThis.fetch,
    );
    page.asksNothing = true;
    globalThis.location.reload();
  };
  const logOut = { isHeard: false };
  const loadAnewAfterLogOut = () => {
    if (logOut.isHeard) {
      return;
    }
    if (isBroken || document.querySelector(`meta[name="${tabs}"]`)) {
      globalThis.history.replaceState(
        null,
        "",
        `${globalThis.location.origin}/`,
      );
    }
    try {
      const [at] = sessionStorage.getItem(loggedOut)?.split(" ") ?? [];
      if (at === undefined || Math.abs(Date.now() - Number(at)) > lasts) {
        sessionStorage.setItem(
          loggedOut,
          `${Date.now()} ${globalThis.location.href}`,
        );
      }
    } catch {
      page.asksNothing = true;
    }
    loadAnew();
    logOut.isHeard = true;
  };
  const logOutNoted = () => {
    try {
      return document.cookie
        .split("; ")
        .find((each) => each.startsWith(`${loggedOut}=`))
        ?.slice(loggedOut.length + 1);
    } catch {
      return undefined;
    }
  };
  const known = logOutNoted();
  const loadAnewIfLater = () => {
    const noted = logOutNoted();
    if (!page.asksNothing && noted !== undefined && noted !== known) {
      loadAnewAfterLogOut();
    }
  };
  const listen = () => {
    try {
      const channel = new BroadcastChannel(tabs);
      channel.addEventListener("message", ({ data }) => {
        const [told, at] = String(data).split(message);
        if (page.channel && told === "" && at !== ` ${known}`) {
          loadAnewAfterLogOut();
        }
      });
      page.channel = channel;
    } catch {
      delete page.channel;
    }
  };
  const own = new Map<Node, () => void>();
  const forgetChanged = (records: MutationRecord[]) => {
    for (const { target } of records) {
      own.delete(target);
    }
  };
  const watch = new MutationObserver(forgetChanged);
  const giveBack = () => {
    forgetChanged(watch.takeRecords());
    watch.disconnect();
    for (const restore of own.values()) {
      restore();
    }
    own.clear();
  };
  const saveNoText = () => {
    giveBack();
    for (const field of document.querySelectorAll("input, textarea, select")) {
      const value = field.getAttribute("autocomplete");
      own.set(field, () => {
        if (value === null) {
          field.removeAttribute("autocomplete");
        } else {
          field.setAttribute("autocomplete", value);
        }
      });
      field.setAttribute("autocomplete", "off");
      watch.observe(field, { attributeFilter: ["autocomplete"] });
    }
  };
  if ("navigation" in globalThis) {
    navigation.addEventListener("navigate", () => {
      saveNoText();
      setTimeout(giveBack, 0);
    });
  }
  globalThis.addEventListener(
    "beforeunload",
    (event) => {
      if (page.asksNothing) {
        event.stopImmediatePropagation();
      }
    },
    { capture: true },
  );
  globalThis.addEventListener("pagehide", () => {
    hide();
    saveNoText();
    document.cookie = `${left}=yes; path=/; samesite=lax`;
    document.cookie = `${left}=; path=/; samesite=lax; max-age=0`;
  });
  globalThis.addEventListener("pageshow", (event: Event) => {
    if ("persisted" in event && event.persisted === true) {
      loadAnew();
    }
  });
  listen();
  const lookAgain = setTimeout(loadAnewIfLater, 100);
  page.handOver = () => {
    page.handOver = () => undefined;
    clearTimeout(lookAgain);
    page.channel?.close();
    delete page.channel;
    loadAnewIfLater();
  };
  const loggedOutAt = Number(known);
  const tick = Math.floor(loggedOutAt);
  const isLoadedForIt =
    load && "type" in load && load.type === "reload" && tick <= askedAt;
  if (
    Math.min(openedAt + 2, askedAt) < loggedOutAt &&
    tick <= Date.now() &&
    isLoadedForIt !== true
  ) {
    loadAnewAfterLogOut();
  }
  return page;
}

export const NEVER_KEPT = `(${neverKeep.toString()})(${JSON.stringify(NAMES)})`;

export function neverComeBack() {
  return neverKeep(NAMES);
}

export function openChannel() {
  try {
    return new BroadcastChannel(TABS);
  } catch {
    return undefined;
  }
}

export function takeChannel() {
  const page = neverComeBack();
  const { channel = openChannel() } = page;
  delete page.channel;
  return channel;
}

export function noteLogOut() {
  neverComeBack().handOver();
  const at = Date.now() + Math.random();
  const message = `${LOGGED_OUT} ${at}`;
  try {
    document.cookie = `${LOGGED_OUT_COOKIE}=${at}; path=/; samesite=lax`;
  } catch {
    return message;
  }
  return message;
}
