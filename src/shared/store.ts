import { useSyncExternalStore } from "react";

export function createStore<Value>(initial: Value) {
  const listeners = new Set<() => void>();
  let current = initial;
  const get = () => current;
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  };
  const set = (next: Value) => {
    if (!("window" in globalThis)) {
      throw new Error("A server shares a store between all visitors");
    }
    if (Object.is(current, next)) {
      return;
    }
    current = next;
    for (const listener of listeners) {
      listener();
    }
  };
  return {
    get,
    set,
    update: (change: (value: Value) => Value) => set(change(current)),
    useValue: () => useSyncExternalStore(subscribe, get, () => initial),
  };
}
