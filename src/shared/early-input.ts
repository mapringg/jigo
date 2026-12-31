import { ScriptOnce } from "@tanstack/react-router";
import { createElement } from "react";
import type { SyntheticEvent } from "react";

const ASKS = "jigo:asks";

function holdEarlyInput(asks: string) {
  type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
  type Tick = HTMLInputElement & { type: "checkbox" | "radio" };
  type Early = { wanted: string; first: string };
  type Press = { at: number; on: HTMLElement; near: Element; says: string };

  const SPLIT = "\n";
  const LATEST_MS = 3000;
  const LOOK_EACH_MS = 50;
  const BUTTONS =
    "button, [role=button], [role=checkbox], [role=combobox], [role=menuitem], [role=radio], [role=switch], [role=tab]";
  const FIELDS = "input, select, textarea";
  const NEAR =
    "li, tr, [role=row], [role=listitem], article, form, section, dialog, [role=dialog], main, body";
  const held = new Map<Field, Early>();
  const over = new AbortController();
  let press: Press | null = null;
  let hasStarted = false;
  let hasLeft = false;
  let isGiving = false;
  let isComposing = false;
  let busyAt = 0;

  const isField = (target: unknown): target is Field =>
    target instanceof Element && target.matches(FIELDS);
  const isTick = (field: Field): field is Tick =>
    field instanceof HTMLInputElement &&
    (field.type === "checkbox" || field.type === "radio");
  const nearest = (on: Element) => on.closest(NEAR) ?? on;
  const says = (on: Element) =>
    [
      on.getAttribute("aria-label"),
      on.textContent,
      nearest(on).textContent,
    ].join(SPLIT);

  const runs = (element: Element) =>
    !element.dispatchEvent(
      new CustomEvent("touchcancel", { cancelable: true, detail: asks }),
    );

  function valueOf(field: Field) {
    if (field instanceof HTMLSelectElement) {
      return [...field.selectedOptions].map(({ value }) => value).join(SPLIT);
    }
    return isTick(field) ? String(field.checked) : field.value;
  }

  function firstOf(field: Field) {
    if (field instanceof HTMLSelectElement) {
      const chosen = [...field.options].filter((each) => each.defaultSelected);
      const top = field.multiple ? [] : [...field.options].slice(0, 1);
      return (chosen.length > 0 ? chosen : top)
        .map(({ value }) => value)
        .join(SPLIT);
    }
    if (field.type === "file" || field.type === "hidden") {
      return field.type === "file" ? "" : field.value;
    }
    return isTick(field) ? String(field.defaultChecked) : field.defaultValue;
  }

  function hold(field: Field) {
    const first = held.get(field)?.first ?? firstOf(field);
    held.set(field, { wanted: valueOf(field), first });
    busyAt = performance.now();
  }

  function holdPress(on: HTMLElement, at: number) {
    press = { at, on, near: nearest(on), says: says(on) };
    busyAt = performance.now();
  }

  const tell = (field: Field, type: string) =>
    field.dispatchEvent(new Event(type, { bubbles: true }));

  function give(field: Field, { wanted, first }: Early) {
    const now = valueOf(field);
    if (now !== wanted && now !== first) {
      return;
    }
    if (field instanceof HTMLSelectElement || field.type === "file") {
      if (now === wanted) {
        tell(field, "input");
        tell(field, "change");
      }
      return;
    }
    if (isTick(field)) {
      if (now === wanted) {
        field.checked = !field.checked;
        field.click();
      }
      return;
    }
    const { selectionStart, selectionEnd } = field;
    field.value = wanted === "" ? " " : "";
    const kind =
      field instanceof HTMLInputElement
        ? HTMLInputElement
        : HTMLTextAreaElement;
    Reflect.set(kind.prototype, "value", wanted, field);
    if (selectionStart !== null && document.activeElement === field) {
      field.setSelectionRange(selectionStart, selectionEnd);
    }
    tell(field, "input");
  }

  function doPress({ at, on, near, says: said }: Press) {
    if (
      performance.now() - at > LATEST_MS ||
      !on.isConnected ||
      !on.checkVisibility() ||
      nearest(on) !== near ||
      says(on) !== said
    ) {
      return;
    }
    if (on instanceof HTMLFormElement) {
      on.requestSubmit();
    } else {
      on.click();
    }
  }

  function start() {
    hasStarted = true;
    busyAt = performance.now();
    for (const field of document.querySelectorAll(FIELDS)) {
      if (
        isField(field) &&
        !hasLeft &&
        !held.has(field) &&
        valueOf(field) !== firstOf(field)
      ) {
        hold(field);
      }
    }
  }

  function look() {
    if (!hasStarted && runs(document.documentElement)) {
      start();
    }
    if (press !== null && performance.now() - press.at > LATEST_MS) {
      press = null;
    }
    isGiving = true;
    let hasGiven = false;
    for (const [field, early] of held) {
      if (!field.isConnected) {
        held.delete(field);
      } else if (!isComposing && runs(field)) {
        held.delete(field);
        give(field, early);
        hasGiven = true;
      }
    }
    if (press !== null && !hasGiven && held.size === 0 && runs(press.on)) {
      const now = press;
      press = null;
      doPress(now);
    }
    isGiving = false;
    if (
      hasStarted &&
      document.readyState === "complete" &&
      performance.now() - busyAt > LATEST_MS
    ) {
      over.abort();
    } else {
      setTimeout(look, LOOK_EACH_MS);
    }
  }

  const listen = (
    types: readonly string[],
    listener: (event: Event) => void,
  ) => {
    const heard = (event: Event) => {
      if (!isGiving) {
        listener(event);
      }
    };
    for (const type of types) {
      addEventListener(type, heard, { capture: true, signal: over.signal });
    }
  };

  listen(["input", "change"], ({ target }) => {
    if (!isField(target)) {
      return;
    }
    if (runs(target)) {
      held.delete(target);
    } else {
      hold(target);
    }
  });
  listen(["compositionstart"], () => {
    isComposing = true;
  });
  listen(["compositionend"], () => {
    isComposing = false;
  });
  listen(["pointerdown", "keydown", "blur"], ({ target, type }) => {
    if (type !== "blur" || target === globalThis) {
      press = null;
    }
  });
  listen(["pagehide"], () => {
    hasLeft = true;
    press = null;
    held.clear();
  });
  listen(["click"], ({ target, timeStamp }) => {
    const on = target instanceof Element ? target.closest(BUTTONS) : null;
    if (!(on instanceof HTMLElement) || on.closest("a[href]") !== null) {
      return;
    }
    const isSender =
      on instanceof HTMLButtonElement &&
      (on.type === "reset" || (on.type === "submit" && on.form !== null));
    if (!isSender && !on.hasAttribute("popovertarget") && !runs(on)) {
      holdPress(on, timeStamp);
    }
  });
  listen(["submit"], (event) => {
    const { target: form, timeStamp } = event;
    const sender = event instanceof SubmitEvent ? event.submitter : null;
    if (
      !(form instanceof HTMLFormElement) ||
      form.hasAttribute("action") ||
      sender?.hasAttribute("formaction") === true ||
      form.method === "dialog" ||
      runs(form)
    ) {
      return;
    }
    event.preventDefault();
    holdPress(sender ?? form, timeStamp);
  });
  look();
}

const SCRIPT = `(${holdEarlyInput.toString()})(${JSON.stringify(ASKS)})`;

export const whenRunning = {
  onTouchCancelCapture: ({ nativeEvent }: SyntheticEvent) => {
    if (nativeEvent instanceof CustomEvent && nativeEvent.detail === ASKS) {
      nativeEvent.preventDefault();
      nativeEvent.stopImmediatePropagation();
    }
  },
};

export function EarlyInput() {
  return createElement(ScriptOnce, null, SCRIPT);
}
