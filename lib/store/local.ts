"use client";

// Tiny localStorage-backed stores with useSyncExternalStore subscriptions.
// Everything lives in the browser for this version — no backend, no auth.

import { useSyncExternalStore } from "react";

type Listener = () => void;

export function createLocalStore<T>(key: string, fallback: T) {
  let cache: T | undefined;
  const listeners = new Set<Listener>();

  function read(): T {
    if (cache !== undefined) return cache;
    try {
      const raw = window.localStorage.getItem(key);
      cache = raw ? (JSON.parse(raw) as T) : fallback;
    } catch {
      cache = fallback;
    }
    return cache;
  }

  function write(next: T) {
    cache = next;
    try {
      window.localStorage.setItem(key, JSON.stringify(next));
    } catch (err) {
      console.warn(`[agentskit] could not persist ${key}`, err);
    }
    listeners.forEach((l) => l());
  }

  function subscribe(listener: Listener) {
    listeners.add(listener);
    const onStorage = (e: StorageEvent) => {
      if (e.key === key) {
        cache = undefined;
        listener();
      }
    };
    window.addEventListener("storage", onStorage);
    return () => {
      listeners.delete(listener);
      window.removeEventListener("storage", onStorage);
    };
  }

  function useValue(): T {
    return useSyncExternalStore(subscribe, read, () => fallback);
  }

  return {
    get: read,
    set: write,
    update: (fn: (prev: T) => T) => write(fn(read())),
    subscribe,
    useValue,
    reset: () => write(fallback),
  };
}

const noop = () => () => {};
/** True after hydration — lets client-only UI avoid hydration mismatches. */
export function useHydrated() {
  return useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );
}
