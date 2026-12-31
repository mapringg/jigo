import { ScriptOnce } from "@tanstack/react-router";
import { createElement } from "react";
import type { SyntheticEvent } from "react";

const ASKS = "jigo:asks";

function holdEarlyInput(asks: string) {
  type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
  type Tick = HTMLInputElement & { type: "checkbox" | "radio" };
  type Early = { wanted: string; first: string; row: string };
  type Press = {
    at: number;
    on: HTMLElement;
    reach: Element;
    near: Element;
    says: string;
  };

  const SPLIT = "\n";
  const LATEST_MS = 3000;
  const SLOW_START_MS = 10_000;
  const LOOK_EACH_MS = 50;
  const LOOK_SELDOM_MS = 500;
  const MARKS =
    "alt aria-checked aria-expanded aria-label aria-pressed aria-selected href src title";
  const BY_BROWSER =
    "label, summary, input, select, [popovertarget], [command], [commandfor]";
  const UNSEEN_CURSOR =
    "[type=email], [type=number], [type=date], [type=time], [type=month], [type=week], [type=datetime-local]";
  const BUTTONS =
    "button, [role=button], [role=checkbox], [role=combobox], [role=menuitem], [role=radio], [role=switch], [role=tab]";
  const MODAL = "dialog:modal";
  const FIELDS = "input, select, textarea";
  const ROW = "li, tr, [role=row], [role=listitem], article";
  const NEAR = `${ROW}, form, section, dialog, [role=dialog], main, body`;
  const held = new Map<Field, Early>();
  const seen = new WeakMap<Field, string>();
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
  const answers = (element: Element, type: string) =>
    !element.dispatchEvent(
      new CustomEvent(type, { cancelable: true, detail: asks }),
    );
  const runs = (element: Element) => answers(element, "encrypted");
  const wakes = (element: Element) => answers(element, "dragend");

  function valueOf(field: Field) {
    if (field instanceof HTMLSelectElement) {
      return [...field.selectedOptions].map(({ value }) => value).join(SPLIT);
    }
    return isTick(field) ? String(field.checked) : field.value;
  }

  function placeOf(near: Element) {
    const beside = [...(near.parentElement?.children ?? [])].filter(
      ({ tagName }) => tagName === near.tagName,
    );
    return [beside.indexOf(near), beside.length].join(SPLIT);
  }

  const marksOf = (each: Element) =>
    MARKS.split(" ")
      .map((name) => each.getAttribute(name) ?? "")
      .join("");

  const lookOf = (each: Element) => each.textContent + marksOf(each);

  const describe = (near: Element) =>
    [near, ...near.querySelectorAll("*")].map((each) => marksOf(each)).join("");

  const besideOf = (field: Field, row: Element) =>
    [...row.querySelectorAll(FIELDS)].map((each) =>
      isField(each) && each !== field && each.type !== "radio"
        ? (held.get(each)?.first ?? valueOf(each))
        : "",
    );

  function rowOf(field: Field) {
    const row = field.closest(ROW);
    return [
      field.name,
      field.getAttribute("aria-label"),
      ...(row === null
        ? []
        : [
            placeOf(row),
            row.textContent,
            describe(row),
            ...besideOf(field, row),
          ]),
    ].join(SPLIT);
  }

  function says(on: Element) {
    const near = nearest(on);
    return [
      lookOf(on),
      placeOf(near),
      near.textContent,
      describe(near),
      ...[...near.querySelectorAll(FIELDS)].map((field) =>
        isField(field) ? valueOf(field) : "",
      ),
    ].join(SPLIT);
  }

  function firstOf(field: Field) {
    if (field instanceof HTMLSelectElement) {
      const chosen = [...field.options].filter((each) => each.defaultSelected);
      const open = [...field.options].filter((each) => !each.disabled);
      const top = field.multiple ? [] : open.slice(0, 1);
      const first = chosen.length > 0 ? chosen : top;
      return first.map(({ value }) => value).join(SPLIT);
    }
    if (field.type === "file") {
      return "";
    }
    return isTick(field)
      ? String(field.defaultChecked)
      : field.defaultValue.replaceAll("\r\n", SPLIT);
  }

  function hold(field: Field) {
    const { first, row } = held.get(field) ?? {
      first: seen.get(field) ?? firstOf(field),
      row: rowOf(field),
    };
    for (const other of held.keys()) {
      if (
        field.type === "radio" &&
        field.name !== "" &&
        other.type === "radio" &&
        other.name === field.name &&
        other.form === field.form
      ) {
        held.delete(other);
      }
    }
    held.set(field, { wanted: valueOf(field), first, row });
    busyAt = performance.now();
  }

  function letGo(field: Field, wanted: string) {
    const row = field.closest(ROW);
    const place = row === null ? "" : placeOf(row);
    const beside = [...held].filter(
      ([other, early]) =>
        other !== field &&
        other.closest(ROW) === row &&
        rowOf(other) === early.row,
    );
    held.delete(field);
    return () => {
      if (row && placeOf(row) === place && valueOf(field) === wanted) {
        for (const [other, early] of beside) {
          early.row = rowOf(other);
        }
      }
    };
  }

  function holdPress(on: HTMLElement, reach: Element, at: number) {
    press = { at, on, reach, near: nearest(on), says: says(on) };
    busyAt = performance.now();
  }

  const tell = (field: Field, type: string) =>
    field.dispatchEvent(new Event(type, { bubbles: true }));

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
        for (const option of field.options) {
          option.selected = wanted.split(SPLIT).includes(option.value);
        }
      }
      if (valueOf(field) === wanted) {
        tell(field, "input");
        tell(field, "change");
      }
      return;
    }
    const { selectionStart, selectionEnd, selectionDirection } = field;
    field.value = wanted === "" ? " " : "";
    const kind =
      field instanceof HTMLInputElement
        ? HTMLInputElement
        : HTMLTextAreaElement;
    Reflect.set(kind.prototype, "value", wanted, field);
    if (selectionStart !== null && document.activeElement === field) {
      field.setSelectionRange(
        selectionStart,
        selectionEnd,
        selectionDirection ?? "none",
      );
    }
    tell(field, "input");
  }

  function canBeReached(on: Element) {
    const { x, y, width, height } = on.getBoundingClientRect();
    const modals = [...document.querySelectorAll(MODAL)];
    const hit = document.elementFromPoint(x + width / 2, y + height / 2);
    return (
      on.isConnected &&
      on.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
      on.closest("[inert]") === null &&
      (modals.length === 0 || modals.some((modal) => modal.contains(on))) &&
      (hit === null || on.contains(hit))
    );
  }

  function doPress({ on, reach, near, says: said }: Press) {
    if (!canBeReached(reach) || nearest(on) !== near || says(on) !== said) {
      return;
    }
    if (on instanceof HTMLFormElement) {
      on.requestSubmit();
    } else {
      on.click();
    }
  }

  function holdFilled() {
    for (const field of document.querySelectorAll(FIELDS)) {
      if (isField(field)) {
        const now = valueOf(field);
        const isRadioOff = field.type === "radio" && now === "false";
        const before = seen.get(field) ?? now;
        if (!held.has(field) && !isRadioOff && before !== now) {
          hold(field);
        }
        seen.set(field, before);
      }
    }
  }

  const hasHiddenCursor = (field: Field) =>
    field === document.activeElement && field.matches(UNSEEN_CURSOR);

  function followPress({ form }: Field) {
    const now = press;
    const on = now?.on;
    const isSender = on instanceof HTMLButtonElement && on.type === "submit";
    const before = isSender ? lookOf(on) : "";
    const alike = [...(form?.querySelectorAll(BUTTONS) ?? [])].filter(
      (each) => isSender && lookOf(each) === before,
    );
    const isFollowed =
      now !== null &&
      form !== null &&
      (isSender ? on.form : on) === form &&
      now.on.closest(ROW) === null &&
      alike.length <= 1 &&
      says(now.on) === now.says;
    return () => {
      if (isFollowed && (!isSender || lookOf(on) === before)) {
        now.says = says(now.on);
      }
    };
  }

  function giveFields(isLeaving = false) {
    let hasGiven = false;
    for (const [field, early] of held) {
      if (!field.isConnected) {
        held.delete(field);
      } else if (
        !isComposing &&
        (isLeaving ||
          press !== null ||
          !hasHiddenCursor(field) ||
          valueOf(field) !== early.wanted) &&
        runs(field)
      ) {
        const isSameRow = rowOf(field) === early.row;
        const followRow = letGo(field, early.wanted);
        const followSender = followPress(field);
        isGiving = true;
        if (isSameRow) {
          give(field, early);
        }
        isGiving = false;
        followRow();
        queueMicrotask(() => {
          followRow();
          followSender();
        });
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
    const isQuiet =
      performance.now() - busyAt > (hasStarted ? LATEST_MS : SLOW_START_MS);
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

  listen(["input", "change", "click"], ({ target, type }) => {
    if (!isField(target) || (type === "click" && !isTick(target))) {
      return;
    }
    const isRunning = runs(target);
    const isUntracked =
      target instanceof HTMLSelectElement || target.type === "file";
    const isHandled = isRunning || (wakes(target) && isUntracked);
    if (!isHandled || (isComposing && held.has(target))) {
      hold(target);
    } else if (type === (isTick(target) ? "click" : "input") || !isRunning) {
      const followRow = letGo(target, valueOf(target));
      followRow();
      setTimeout(followRow, 0);
    }
  });
  listen(["compositionstart", "compositionend"], ({ type }) => {
    isComposing = type === "compositionstart";
  });
  listen(["pointerdown", "keydown", "blur"], ({ target, type }) => {
    if (type !== "blur" || target === globalThis) {
      press = null;
    }
  });
  listen(["focusout", "keydown"], (event) => {
    if (!(event instanceof KeyboardEvent) || event.key === "Enter") {
      giveFields(true);
    }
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
      field.setAttribute("autocomplete", help ?? "");
      if (help === null) {
        field.removeAttribute("autocomplete");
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
    const isLabelled =
      !(on instanceof HTMLButtonElement) &&
      (on.closest("label")?.control ?? on) !== on;
    const actsByItself = isSender || isLabelled || on.matches(BY_BROWSER);
    if (!actsByItself && !runs(on) && !wakes(on)) {
      holdPress(on, on, timeStamp);
    }
  });
  listen(["submit"], (event) => {
    const { target: form, timeStamp } = event;
    const sender = event instanceof SubmitEvent ? event.submitter : null;
    if (
      !(form instanceof HTMLFormElement) ||
      (form.getAttribute("action") ?? "") !== "" ||
      sender?.hasAttribute("formaction") === true ||
      form.method === "dialog"
    ) {
      return;
    }
    const isRunning = runs(form) || wakes(form);
    if (isRunning && [...held.keys()].every((field) => field.form !== form)) {
      return;
    }
    event.preventDefault();
    event.stopImmediatePropagation();
    const field = document.activeElement;
    const isSeen = sender !== null && canBeReached(sender);
    const written = field !== null && form.contains(field) ? field : form;
    holdPress(sender ?? form, isSeen ? sender : written, timeStamp);
  });
  lookAgain();
}

const SCRIPT = `(${holdEarlyInput.toString()})(${JSON.stringify(ASKS)})`;

function answer(event: SyntheticEvent) {
  const { nativeEvent } = event;
  if (nativeEvent instanceof CustomEvent && nativeEvent.detail === ASKS) {
    event.preventDefault();
    event.stopPropagation();
    nativeEvent.stopImmediatePropagation();
  }
}

export const whenRunning = {
  onDragEndCapture: answer,
  onEncryptedCapture: answer,
};

export function EarlyInput() {
  return createElement(ScriptOnce, null, SCRIPT);
}
