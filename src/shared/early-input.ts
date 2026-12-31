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
  const LOOK_SELDOM_MS = 500;
  const STATES = [
    "aria-label",
    "aria-checked",
    "aria-expanded",
    "aria-pressed",
    "aria-selected",
  ];
  const BUTTONS =
    "button, [role=button], [role=checkbox], [role=combobox], [role=menuitem], [role=radio], [role=switch], [role=tab]";
  const FIELDS = "input, select, textarea";
  const NEAR =
    "li, tr, [role=row], [role=listitem], article, form, section, dialog, [role=dialog], main, body";
  const held = new Map<Field, Early>();
  const notKept = new Map<Element, string | null>();
  let press: Press | null = null;
  let isWaiting = false;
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

  const says = (on: Element) =>
    [
      ...STATES.map((name) => on.getAttribute(name)),
      on.textContent,
      nearest(on).textContent,
      ...[...nearest(on).querySelectorAll(FIELDS)].map((field) =>
        isField(field) ? valueOf(field) : "",
      ),
    ].join(SPLIT);

  function firstOf(field: Field) {
    if (field instanceof HTMLSelectElement) {
      const chosen = [...field.options].filter((each) => each.defaultSelected);
      const open = [...field.options].filter((each) => !each.disabled);
      const top = field.multiple ? [] : open.slice(0, 1);
      return (chosen.length > 0 ? chosen : top)
        .map(({ value }) => value)
        .join(SPLIT);
    }
    if (field.type === "file") {
      return "";
    }
    return isTick(field)
      ? String(field.defaultChecked)
      : field.defaultValue.replaceAll("\r\n", SPLIT);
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

  function choose(field: HTMLSelectElement, wanted: string) {
    const values = wanted.split(SPLIT);
    for (const option of field.options) {
      option.selected = values.includes(option.value);
    }
  }

  function give(field: Field, { wanted, first }: Early) {
    const now = valueOf(field);
    if (
      wanted === first ||
      (now !== wanted && now !== first) ||
      field.matches(":disabled")
    ) {
      return;
    }
    if (isTick(field)) {
      if (now === wanted) {
        field.checked = !field.checked;
      }
      field.click();
      return;
    }
    if (field instanceof HTMLSelectElement || field.type === "file") {
      if (field instanceof HTMLSelectElement && now !== wanted) {
        choose(field, wanted);
      }
      if (valueOf(field) === wanted) {
        tell(field, "input");
        tell(field, "change");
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

  const mayBeFilled = (field: Field) =>
    !["color", "file", "hidden", "range"].includes(field.type) &&
    !(field.type === "radio" && valueOf(field) === "false");

  function holdFilled() {
    for (const field of document.querySelectorAll(FIELDS)) {
      if (
        isField(field) &&
        !held.has(field) &&
        mayBeFilled(field) &&
        valueOf(field) !== firstOf(field)
      ) {
        hold(field);
      }
    }
  }

  const hasHiddenCursor = (field: Field) =>
    field === document.activeElement &&
    ["email", "number"].includes(field.type);

  function followOwnText() {
    const now = press;
    if (now !== null && says(now.on) === now.says) {
      queueMicrotask(() => {
        now.says = says(now.on);
      });
    }
  }

  function giveFields(isLeaving = false) {
    let hasGiven = false;
    for (const [field, early] of held) {
      if (!field.isConnected) {
        held.delete(field);
      } else if (
        !isComposing &&
        (isLeaving || press !== null || !hasHiddenCursor(field)) &&
        runs(field)
      ) {
        held.delete(field);
        followOwnText();
        isGiving = true;
        give(field, early);
        isGiving = false;
        hasGiven = true;
      }
    }
    return hasGiven;
  }

  function givePress() {
    if (press === null || held.size > 0 || !runs(press.on)) {
      return;
    }
    const { on } = press;
    const form = on instanceof HTMLButtonElement ? on.form : null;
    if (form === null || runs(form)) {
      const now = press;
      press = null;
      isGiving = true;
      doPress(now);
      isGiving = false;
    }
  }

  function look() {
    hasStarted ||= runs(document.documentElement);
    if (!hasStarted && !hasLeft) {
      holdFilled();
    }
    if (press !== null && performance.now() - press.at > LATEST_MS) {
      press = null;
    }
    if (!giveFields()) {
      givePress();
    }
  }

  function lookAgain() {
    if (isWaiting || (hasStarted && press === null && held.size === 0)) {
      return;
    }
    isWaiting = true;
    const isQuiet = hasStarted && performance.now() - busyAt > LATEST_MS;
    setTimeout(
      () => {
        isWaiting = false;
        look();
        lookAgain();
      },
      isQuiet ? LOOK_SELDOM_MS : LOOK_EACH_MS,
    );
  }

  const listen = (
    types: readonly string[],
    listener: (event: Event) => void,
  ) => {
    const heard = (event: Event) => {
      if (!isGiving) {
        listener(event);
        lookAgain();
      }
    };
    for (const type of types) {
      addEventListener(type, heard, { capture: true });
    }
  };

  listen(["input", "change"], ({ target, type }) => {
    if (!isField(target)) {
      return;
    }
    if (!runs(target)) {
      hold(target);
    } else if (type === "input") {
      held.delete(target);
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
  listen(["focusout"], () => {
    giveFields(true);
  });
  listen(["reset"], ({ target }) => {
    for (const field of held.keys()) {
      if (field.form === target) {
        held.delete(field);
      }
    }
  });
  listen(["pagehide"], () => {
    hasLeft = true;
    press = null;
    held.clear();
    for (const field of document.querySelectorAll(FIELDS)) {
      notKept.set(field, field.getAttribute("autocomplete"));
      field.setAttribute("autocomplete", "off");
    }
  });
  listen(["pageshow"], () => {
    for (const [field, help] of notKept) {
      if (help === null) {
        field.removeAttribute("autocomplete");
      } else {
        field.setAttribute("autocomplete", help);
      }
    }
    notKept.clear();
  });
  listen(["click"], ({ target, timeStamp }) => {
    const on = target instanceof Element ? target.closest(BUTTONS) : null;
    if (!(on instanceof HTMLElement) || on.closest("a[href]") !== null) {
      return;
    }
    const isSender =
      on instanceof HTMLButtonElement &&
      (on.type === "reset" || (on.type === "submit" && on.form !== null));
    const actsByItself =
      isSender ||
      on.hasAttribute("popovertarget") ||
      on.hasAttribute("commandfor") ||
      (on.closest("label")?.control ?? on) !== on;
    if (!actsByItself && !runs(on)) {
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
  lookAgain();
}

const SCRIPT = `(${holdEarlyInput.toString()})(${JSON.stringify(ASKS)})`;

export const whenRunning = {
  onTouchCancelCapture: (event: SyntheticEvent) => {
    const { nativeEvent } = event;
    if (nativeEvent instanceof CustomEvent && nativeEvent.detail === ASKS) {
      event.preventDefault();
      event.stopPropagation();
      nativeEvent.stopImmediatePropagation();
    }
  },
};

export function EarlyInput() {
  return createElement(ScriptOnce, null, SCRIPT);
}
