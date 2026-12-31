export const LEFT_COOKIE = "left-this-page";

export const HIDDEN =
  "*, ::before, ::after, ::backdrop { visibility: hidden !important; transition: none !important; }";

function neverKeep(cookie: string, hidden: string) {
  const mark = Symbol.for("jigo.never-kept");
  if (mark in globalThis) {
    return;
  }
  Object.assign(globalThis, { [mark]: true });
  const sheet = new CSSStyleSheet();
  sheet.insertRule(hidden);
  const hide = () => {
    if (!document.adoptedStyleSheets.includes(sheet)) {
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    }
  };
  globalThis.addEventListener("pagehide", () => {
    hide();
    document.cookie = `${cookie}=yes; path=/; samesite=lax`;
    document.cookie = `${cookie}=; path=/; samesite=lax; max-age=0`;
  });
  globalThis.addEventListener("pageshow", (event: Event) => {
    if ("persisted" in event && event.persisted === true) {
      hide();
      globalThis.fetch = Object.assign(
        async () => Promise.race<never>([]),
        globalThis.fetch,
      );
      globalThis.location.reload();
    }
  });
}

export const NEVER_KEPT = `(${neverKeep.toString()})(${JSON.stringify(LEFT_COOKIE)}, ${JSON.stringify(HIDDEN)})`;

export function neverComeBack() {
  neverKeep(LEFT_COOKIE, HIDDEN);
}
