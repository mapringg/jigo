const STARTS_WITHIN_MS = 300;
const JUMPS_WITHIN_MS = 50;
const FRAME_MS = 1000 / 60;
const CHANGES_WITH_A_LATE_JUMP = 4;

const hand = { isDown: false };

function noticePress({ type, pointerType, buttons }: PointerEvent) {
  if (pointerType !== "touch") {
    hand.isDown = type !== "pointercancel" && buttons > 0;
  }
}

function noticeTouch(event: Event) {
  if (event instanceof TouchEvent) {
    hand.isDown = event.touches.length > 0;
  }
}

function noticeFinger(event: TouchEvent) {
  noticeTouch(event);
  for (const type of ["touchend", "touchcancel"] as const) {
    if (event.target instanceof Element) {
      event.target.addEventListener(type, noticeTouch, {
        passive: true,
        once: true,
      });
    }
  }
}

export function watchHand() {
  const listen = { capture: true, passive: true };
  for (const type of [
    "pointerdown",
    "pointermove",
    "pointerup",
    "pointercancel",
  ] as const) {
    addEventListener(type, noticePress, listen);
  }
  addEventListener("touchstart", noticeFinger, listen);
}

const touches = (box: Element, changes: readonly MutationRecord[]) =>
  changes.some(
    ({ target, addedNodes }) =>
      box.contains(target) ||
      [...addedNodes].some((node) => node.contains(box)),
  );

function untilDrawn(ms: number) {
  const until = performance.now() + ms;
  let framesLeft = ms / FRAME_MS;
  const count = () => {
    framesLeft -= 1;
    if (framesLeft > 0) {
      requestAnimationFrame(count);
    }
  };
  requestAnimationFrame(count);
  return () => framesLeft > 0 || performance.now() < until;
}

type Late = { readonly isOpen: () => boolean; readonly count: number };

export function jumpsOfPage() {
  const late = new WeakMap<Element, Late>();
  let isStarting = untilDrawn(STARTS_WITHIN_MS);
  const lateFor = (box: Element, isReplaced: boolean) => {
    const last = late.get(box) ?? { isOpen: () => false, count: 0 };
    if (
      !isReplaced &&
      (last.isOpen() || last.count === CHANGES_WITH_A_LATE_JUMP)
    ) {
      return last;
    }
    const next = {
      isOpen: untilDrawn(JUMPS_WITHIN_MS),
      count: isReplaced ? last.count : last.count + 1,
    };
    late.set(box, next);
    return next;
  };
  return {
    stillStarts: () => {
      isStarting = untilDrawn(STARTS_WITHIN_MS);
    },
    mayMove: (
      box: Element,
      changes: readonly MutationRecord[],
      isReplaced: boolean,
    ) => {
      const { isOpen } = touches(box, changes)
        ? lateFor(box, isReplaced)
        : (late.get(box) ?? { isOpen: () => false });
      return !hand.isDown && (isStarting() || isOpen());
    },
  };
}
