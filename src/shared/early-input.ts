import type { SyntheticEvent } from "react";

const ASKS = "jigo:asks";

function holdEarlyInput(asks: string) {
  type Field = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
  type Early = {
    first: string;
    wanted: string;
    cursor: number | null;
    isSame: () => boolean;
  };

  const SPLIT = "\n";
  const PROPS = "__reactProps$";
  const LOOK_EACH_MS = 50;
  const FIELDS = "input, select, textarea";
  const PAGE = "main, dialog, [role=dialog], body";
  const CHANGES_BY_ITSELF =
    "script, style, template, textarea, time, output, [aria-live], [role=status], [role=alert]";
  const SEARCH =
    "[type=search], [role=searchbox], [enterkeyhint=search], search *, [role=search] *";
  const MARKS = "alt aria-label href name placeholder src title value";
  const held = new Map<Field, Early>();
  let running: ReadonlySet<Field> = new Set();
  let isWaiting = false;
  let isTelling = false;

  const isField = (target: unknown): target is Field =>
    target instanceof Element && target.matches(FIELDS);
  const isTick = (field: Field): field is HTMLInputElement =>
    field instanceof HTMLInputElement &&
    (field.type === "checkbox" || field.type === "radio");
  const answers = (on: Element, type: string, act?: () => void) =>
    !on.dispatchEvent(
      new CustomEvent(type, { cancelable: true, detail: { asks, act } }),
    );
  const runs = (on: Element) => answers(on, "encrypted");
  const wakes = (on: Element) => answers(on, "dragend");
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

  function propsOf(field: Field) {
    const key = Object.keys(field).find((each) => each.startsWith(PROPS));
    const props: unknown = Reflect.get(field, key ?? PROPS);
    return typeof props === "object" && props !== null ? props : undefined;
  }

  function appsOf(field: Field) {
    const name = isTick(field) ? "checked" : "value";
    const value: unknown = Reflect.get(propsOf(field) ?? {}, name) ?? null;
    const all = [value].flat().map(String);
    if (value === null) {
      return firstOf(field);
    }
    if (field instanceof HTMLSelectElement) {
      const options = [...field.options].map((option) => option.value);
      const chosen = options.filter((option) => all.includes(option));
      return chosen.length > 0 || field.multiple
        ? chosen.join(SPLIT)
        : firstOf(field);
    }
    return all.join(SPLIT).replaceAll("\r\n", SPLIT);
  }

  function setterOf(field: Field) {
    const name = isTick(field) ? "checked" : "value";
    return propsOf(field) === undefined
      ? undefined
      : Reflect.getOwnPropertyDescriptor(field, name)?.set;
  }

  function lookOf(node: Node) {
    return node instanceof Element
      ? MARKS.split(" ")
          .map((name) => node.getAttribute(name) ?? "")
          .join("")
      : (node.nodeValue ?? "").trim();
  }

  const kindOf = (field: Element) =>
    ["type", "name", "aria-label", "placeholder"]
      .map((name) => field.getAttribute(name) ?? "")
      .join(SPLIT) + field.tagName;

  function placesOf(field: Field, page: Element) {
    const places: string[] = [];
    for (let on: Element = field; on !== page;) {
      const parent = on.parentElement ?? page;
      const alike = [...parent.children].filter((each) =>
        [each, ...each.querySelectorAll(FIELDS)].some(
          (other) => kindOf(other) === kindOf(field),
        ),
      );
      places.push(`${alike.indexOf(on) + 1} of ${alike.length}`);
      on = parent;
    }
    return places;
  }

  function looksIn(page: Element, isAlone: boolean) {
    const looks = new Map<Node, string>();
    const parts: string[] = [];
    const { SHOW_ELEMENT, SHOW_TEXT, SHOW_COMMENT } = NodeFilter;
    const nodes = document.createTreeWalker(
      page,
      SHOW_ELEMENT + SHOW_TEXT + SHOW_COMMENT,
    );
    while (nodes.nextNode() !== null) {
      const { currentNode: node } = nodes;
      const on = node instanceof Element ? node : node.parentElement;
      if (node instanceof Comment) {
        if (node.data.startsWith("$")) {
          parts.push(node.data);
        } else if (node.data === "/$") {
          parts.pop();
        }
      } else if (
        lookOf(node) !== "" &&
        on?.closest(CHANGES_BY_ITSELF) === null &&
        !(isAlone && parts.some((part) => /^\$[?~]$/u.test(part)))
      ) {
        looks.set(node, lookOf(node));
      }
    }
    return looks;
  }

  function remember(field: Field) {
    const page = field.closest(PAGE) ?? field;
    const places = placesOf(field, page);
    const isAlone = places.every((place) => place === "1 of 1");
    const isSearch = isAlone && field.matches(SEARCH);
    const looks = isSearch ? [] : [...looksIn(page, isAlone)];
    return () =>
      page.contains(field) &&
      placesOf(field, page).join("") === places.join("") &&
      looks.every(
        ([node, look]) => page.contains(node) && lookOf(node) === look,
      );
  }

  function hold(field: Field) {
    const { first, isSame } = held.get(field) ?? {
      first: firstOf(field),
      isSame: remember(field),
    };
    const cursor =
      field instanceof HTMLSelectElement ? null : field.selectionStart;
    held.set(field, { first, wanted: valueOf(field), cursor, isSame });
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
      field.checked = value === "true";
    } else {
      field.value = value;
    }
  }

  function showText(
    field: HTMLInputElement | HTMLTextAreaElement,
    { wanted, cursor }: Early,
  ) {
    if (field.value !== wanted) {
      show(field, "value", wanted);
      if (field === document.activeElement && cursor !== null) {
        field.setSelectionRange(cursor, cursor);
      }
    }
  }

  function showLostText() {
    for (const [field, early] of held) {
      if (
        !(field instanceof HTMLSelectElement) &&
        !isTick(field) &&
        field.type !== "file" &&
        field.value !== early.wanted &&
        field.value === early.first &&
        appsOf(field) === early.first &&
        setterOf(field) !== undefined &&
        runs(field) &&
        early.isSame()
      ) {
        showText(field, early);
      }
    }
  }

  function tell(field: Field, early: Early) {
    const { first, wanted, isSame } = early;
    const now = valueOf(field);
    const apps = appsOf(field);
    const setInReact = setterOf(field);
    const isKnown =
      setInReact !== undefined || field instanceof HTMLSelectElement;
    if (!isKnown || wanted === first || (now !== wanted && now !== first)) {
      return;
    }
    if (
      apps !== first ||
      field.type === "file" ||
      field.matches(":disabled") ||
      !isSame()
    ) {
      put(field, apps);
    } else if (field instanceof HTMLSelectElement) {
      put(field, wanted);
      field.dispatchEvent(new Event("change", { bubbles: true }));
    } else if (isTick(field)) {
      put(field, first);
      field.click();
    } else {
      setInReact?.call(document.createElement(field.tagName), first);
      showText(field, early);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }

  function tellAll(isReady = (_field: Field) => true) {
    const ready = [...held].filter(
      ([field]) => !field.isConnected || (isReady(field) && wakes(field)),
    );
    for (const [field] of ready) {
      held.delete(field);
    }
    const early = ready.filter(([field]) => field.isConnected);
    const [first] = early;
    if (first !== undefined) {
      isTelling = true;
      answers(first[0], "encrypted", () => {
        for (const each of early) {
          tell(...each);
        }
      });
      isTelling = false;
    }
  }

  function lookAgain() {
    if (!isWaiting && held.size > 0) {
      isWaiting = true;
      setTimeout(() => {
        isWaiting = false;
        const before = running;
        running = new Set([...held.keys()].filter((field) => wakes(field)));
        showLostText();
        tellAll((field) => before.has(field));
        lookAgain();
      }, LOOK_EACH_MS);
    }
  }

  function listen(
    types: readonly string[],
    listener: (event: Event) => void,
    capture = true,
  ) {
    const heard = (event: Event) => {
      if (!isTelling) {
        listener(event);
        lookAgain();
      }
    };
    for (const type of types) {
      addEventListener(type, heard, { capture });
    }
  }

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
    const isUntracked =
      target instanceof HTMLSelectElement || target.type === "file";
    const isHandled =
      runs(target) ||
      (isTick(target) ? wakesTick(target) : wakes(target) && isUntracked);
    forgetGroup(target);
    if (!isHandled) {
      hold(target);
    } else if (type !== "change" || isUntracked) {
      held.delete(target);
    }
  });
  const BEFORE_A_CHANGE =
    "keydown pointerdown beforeinput compositionstart selectionchange";
  listen(BEFORE_A_CHANGE.split(" "), () => {
    const field = document.activeElement;
    if (isField(field) && valueOf(field) === held.get(field)?.wanted) {
      hold(field);
    }
    tellAll();
  });
  new MutationObserver(showLostText).observe(document, {
    subtree: true,
    childList: true,
    attributes: true,
  });
  listen(["reset"], ({ target }) => {
    for (const field of held.keys()) {
      if (field.form === target) {
        held.delete(field);
      }
    }
  });

  function guardForm(event: Event) {
    const { target: form, eventPhase } = event;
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
    if (isRunning && eventPhase === Event.CAPTURING_PHASE) {
      tellAll();
      if ([...held.keys()].some((field) => field.form === form)) {
        event.preventDefault();
        event.stopImmediatePropagation();
      }
    } else if (!isRunning && eventPhase === Event.BUBBLING_PHASE) {
      event.preventDefault();
    }
  }
  listen(["submit"], guardForm);
  listen(["submit"], guardForm, false);
}

export const EARLY_INPUT = `(${holdEarlyInput.toString()})(${JSON.stringify(ASKS)})`;

const isQuestion = (detail: unknown): detail is { act?: () => void } =>
  typeof detail === "object" &&
  detail !== null &&
  "asks" in detail &&
  detail.asks === ASKS;

function answer(event: SyntheticEvent) {
  const { nativeEvent } = event;
  if (nativeEvent instanceof CustomEvent && isQuestion(nativeEvent.detail)) {
    event.preventDefault();
    event.stopPropagation();
    nativeEvent.stopImmediatePropagation();
    nativeEvent.detail.act?.();
  }
}

export const whenRunning = {
  onDragEndCapture: answer,
  onEncryptedCapture: answer,
};
