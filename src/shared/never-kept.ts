export const LEFT_COOKIE = "left-this-page";

export const HIDDEN =
  "*, ::before, ::after, ::backdrop { visibility: hidden !important; transition: none !important; }";

declare global {
  var jigoPage: { asksNothing: boolean } | undefined;
}

function neverKeep(cookie: string, hidden: string) {
  if (globalThis.jigoPage) {
    return globalThis.jigoPage;
  }
  const page = { asksNothing: false };
  globalThis.jigoPage = page;
  const sheet = new CSSStyleSheet();
  sheet.insertRule(hidden);
  const hide = () => {
    if (!document.adoptedStyleSheets.includes(sheet)) {
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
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
    document.cookie = `${cookie}=yes; path=/; samesite=lax`;
    document.cookie = `${cookie}=; path=/; samesite=lax; max-age=0`;
  });
  globalThis.addEventListener("pageshow", (event: Event) => {
    if ("persisted" in event && event.persisted === true) {
      globalThis.fetch = Object.assign(
        async () => Promise.race<never>([]),
        globalThis.fetch,
      );
      page.asksNothing = true;
      globalThis.location.reload();
    }
  });
  return page;
}

export const NEVER_KEPT = `(${neverKeep.toString()})(${JSON.stringify(LEFT_COOKIE)}, ${JSON.stringify(HIDDEN)})`;

export function neverComeBack() {
  return neverKeep(LEFT_COOKIE, HIDDEN);
}
