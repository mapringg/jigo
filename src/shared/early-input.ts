import { ScriptOnce } from "@tanstack/react-router";
import { createElement } from "react";
import type { SyntheticEvent } from "react";

const ASKS = "jigo:asks";

function holdEarlyInput(asks: string) {
  type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
  type Early = {
    first: string;
    wanted: string;
    row: string;
    cursor: number | null;
  };

  const SPLIT = "\n";
  const LOOK_EACH_MS = 50;
  const FIELDS = "input, select, textarea";
  const ROW = "li, tr, [role=row], [role=listitem], article";
  const MARKS = ["alt", "aria-label", "href", "src", "title"];
  const held = new Map<Field, Early>();
  const notKept = new Map<Element, string | null>();
  let isWaiting = false;
  let isTelling = false;

  const isField = (target: unknown): target is Field =>
    target instanceof Element && target.matches(FIELDS);
  const isTick = (field: Field): field is HTMLInputElement =>
    field instanceof HTMLInputElement &&
    (field.type === "checkbox" || field.type === "radio");
  const fieldsIn = (near: ParentNode) =>
    [...near.querySelectorAll(FIELDS)].filter((each) => isField(each));
  const answers = (element: Element, type: string) =>
    !element.dispatchEvent(
      new CustomEvent(type, { cancelable: true, detail: asks }),
    );
  const runs = (element: Element) => answers(element, "encrypted");
  const wakes = (element: Element) => answers(element, "dragend");
  const show = (field: Field, name: "checked" | "value", value: unknown) =>
    Reflect.set(Reflect.getPrototypeOf(field) ?? field, name, value, field);

  function valueOf(field: Field) {
    if (field instanceof HTMLSelectElement) {
      return [...field.selectedOptions].map(({ value }) => value).join(SPLIT);
    }
    return isTick(field) ? String(field.checked) : field.value;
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

  function outerRow(on: Element): Element | null {
    const row = on.closest(ROW);
    const outside = row?.parentElement;
    return outside ? (outerRow(outside) ?? row) : row;
  }

  const lookOf = (near: Element) =>
    [near, ...near.querySelectorAll("*")]
      .flatMap((each) => MARKS.map((name) => each.getAttribute(name)))
      .join(SPLIT) + near.textContent;

  const valuesIn = (near: Element, except?: Field) =>
    fieldsIn(near)
      .filter((each) => each !== except && each.type !== "radio")
      .map((each) => held.get(each)?.first ?? valueOf(each));

  function othersOf(row: Element) {
    const rows = [...(row.parentElement?.children ?? [])].filter(
      ({ tagName }) => tagName === row.tagName,
    );
    const others = rows.map((each) =>
      each === row ? "" : [lookOf(each), ...valuesIn(each)].join(SPLIT),
    );
    return [rows.indexOf(row), ...others].join(SPLIT);
  }

  function rowOf(field: Field) {
    const row = outerRow(field);
    return row === null
      ? ""
      : [othersOf(row), lookOf(row), ...valuesIn(row, field)].join(SPLIT);
  }

  function letGo(field: Field, wanted: string) {
    const row = outerRow(field);
    const around = row && othersOf(row);
    const beside = [...held].filter(
      ([other, early]) =>
        row !== null &&
        other !== field &&
        outerRow(other) === row &&
        rowOf(other) === early.row,
    );
    held.delete(field);
    return () => {
      if (row && othersOf(row) === around && valueOf(field) === wanted) {
        for (const [other, early] of beside) {
          early.row = rowOf(other);
        }
      }
    };
  }

  function hold(field: Field) {
    const { first, row } = held.get(field) ?? {
      first: firstOf(field),
      row: rowOf(field),
    };
    const cursor =
      field instanceof HTMLSelectElement ? null : field.selectionStart;
    held.set(field, { first, wanted: valueOf(field), row, cursor });
  }

  function forgetGroup({ type, name, form }: Field) {
    for (const other of held.keys()) {
      const isBeside = other.name === name && other.form === form;
      if (type === "radio" && name !== "" && isBeside) {
        held.delete(other);
      }
    }
  }

  function put(field: Field, value: string) {
    if (field instanceof HTMLSelectElement) {
      for (const option of field.options) {
        option.selected = value.split(SPLIT).includes(option.value);
      }
    } else if (isTick(field)) {
      show(field, "checked", value === "true");
    } else {
      show(field, "value", value);
    }
  }

  function forgetInReact(field: Field) {
    const own = Reflect.getOwnPropertyDescriptor(field, "value");
    const spare = document.createElement(field.tagName);
    own?.set?.call(spare, `${field.value} `);
  }

  function tell(field: Field, { first, wanted, row, cursor }: Early) {
    const now = valueOf(field);
    const isMine = rowOf(field) === row && !field.matches(":disabled");
    if (wanted === first || (now !== wanted && now !== first)) {
      return;
    }
    if (field.type === "file" || !isMine) {
      if (now === wanted && field.type !== "checkbox") {
        put(field, first);
      }
      return;
    }
    if (isTick(field)) {
      field.checked = first === "true";
      field.click();
      return;
    }
    if (now !== wanted) {
      put(field, wanted);
      const isWritten = !(field instanceof HTMLSelectElement);
      if (isWritten && field === document.activeElement && cursor !== null) {
        field.setSelectionRange(cursor, cursor);
      }
    }
    if (!(field instanceof HTMLSelectElement)) {
      forgetInReact(field);
    }
    for (const type of ["input", "change"]) {
      if (type === "input" || field instanceof HTMLSelectElement) {
        field.dispatchEvent(new Event(type, { bubbles: true }));
      }
    }
  }

  function tellAll() {
    for (const [field, early] of held) {
      if (!field.isConnected) {
        held.delete(field);
      } else if (runs(field) || wakes(field)) {
        const follow = letGo(field, early.wanted);
        isTelling = true;
        held.set(field, early);
        tell(field, early);
        held.delete(field);
        isTelling = false;
        follow();
        queueMicrotask(follow);
      }
    }
  }

  function lookAgain() {
    if (!isWaiting && held.size > 0) {
      isWaiting = true;
      setTimeout(() => {
        isWaiting = false;
        tellAll();
        lookAgain();
      }, LOOK_EACH_MS);
    }
  }

  const listen = (
    types: readonly string[],
    listener: (event: Event) => void,
  ) => {
    const heard = (event: Event) => {
      if (!isTelling) {
        listener(event);
        lookAgain();
      }
    };
    for (const type of types) {
      addEventListener(type, heard, { capture: true });
    }
  };

  function wakesTick(field: HTMLInputElement) {
    const now = field.checked;
    show(field, "checked", !now);
    const isAwake = wakes(field);
    show(field, "checked", now);
    return isAwake;
  }

  listen(["input", "change", "click"], ({ target, type }) => {
    if (!isField(target) || (type === "click") !== isTick(target)) {
      return;
    }
    const wasRunning = runs(target);
    const isUntracked =
      target instanceof HTMLSelectElement || target.type === "file";
    const isHandled =
      wasRunning ||
      (isTick(target) ? wakesTick(target) : wakes(target) && isUntracked);
    forgetGroup(target);
    if (!isHandled) {
      hold(target);
    } else if (held.has(target) && (type !== "change" || isUntracked)) {
      const follow = letGo(target, valueOf(target));
      follow();
      setTimeout(follow, 0);
    }
  });
  listen(["keydown", "focusout"], ({ target }) => {
    const early = isField(target) ? held.get(target) : undefined;
    if (isField(target) && valueOf(target) === early?.wanted) {
      hold(target);
    }
    tellAll();
  });
  listen(["reset"], ({ target }) => {
    for (const field of held.keys()) {
      if (field.form === target) {
        held.delete(field);
      }
    }
  });
  listen(["submit"], (event) => {
    const { target: form } = event;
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
    tellAll();
    if (!isRunning || [...held.keys()].some((field) => field.form === form)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  });
  listen(["pagehide"], () => {
    held.clear();
    for (const field of fieldsIn(document)) {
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
