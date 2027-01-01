export const LEFT_COOKIE = "left-this-page";
export const LOGGED_OUT_COOKIE = "logged-out-at";
export const TABS = "page-person";

export const HIDDEN =
  "*, ::before, ::after, ::backdrop { visibility: hidden !important; transition: none !important; }";

type Kept = { asksNothing: boolean; handOver: () => void };

declare global {
  var jigoPage: Kept | undefined;
}

type Names = {
  readonly left: string;
  readonly loggedOut: string;
  readonly tabs: string;
  readonly hidden: string;
};

const NAMES: Names = {
  left: LEFT_COOKIE,
  loggedOut: LOGGED_OUT_COOKIE,
  tabs: TABS,
  hidden: HIDDEN,
};

function neverKeep({ left, loggedOut, tabs, hidden }: Names) {
  if (globalThis.jigoPage) {
    return globalThis.jigoPage;
  }
  const [load] = performance.getEntriesByType("navigation");
  const askedAt =
    Date.now() -
    performance.now() +
    (load && "fetchStart" in load ? Number(load.fetchStart) : 0);
  const others = new BroadcastChannel(tabs);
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
  const loadAnewIfOld = () => {
    const noted = document.cookie
      .split("; ")
      .find((each) => each.startsWith(`${loggedOut}=`));
    const loggedOutAt = Number(noted?.slice(loggedOut.length + 1));
    if (askedAt < loggedOutAt && loggedOutAt <= Date.now()) {
      loadAnew();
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
  page.handOver = () => {
    page.handOver = () => undefined;
    others.close();
    loadAnewIfOld();
  };
  others.addEventListener("message", loadAnewIfOld);
  loadAnewIfOld();
  return page;
}

export const NEVER_KEPT = `(${neverKeep.toString()})(${JSON.stringify(NAMES)})`;

export function neverComeBack() {
  return neverKeep(NAMES);
}

export function noteLogOut() {
  neverComeBack().handOver();
  document.cookie = `${LOGGED_OUT_COOKIE}=${Date.now()}; path=/; samesite=lax`;
}
