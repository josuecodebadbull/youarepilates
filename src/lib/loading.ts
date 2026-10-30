"use client";

import { useSyncExternalStore } from "react";

/**
 * App-wide "something is loading" state for the full-screen ReformerLoader (GlobalLoader).
 * Anything can wrap a promise with `trackLoading`; server calls do it automatically
 * through src/lib/firebase/callable.ts.
 */

interface LoadingState {
  active: boolean;
  /** Label of the most recent pending task. */
  label: string;
}

const pending: { id: number; label: string }[] = [];
let nextId = 0;
let snapshot: LoadingState = { active: false, label: "" };
const listeners = new Set<() => void>();

function emit() {
  const last = pending[pending.length - 1];
  snapshot = { active: pending.length > 0, label: last?.label ?? "" };
  listeners.forEach((listener) => listener());
}

export function trackLoading<T>(promise: Promise<T>, label = "Cargando"): Promise<T> {
  const id = nextId++;
  pending.push({ id, label });
  emit();
  const done = () => {
    const index = pending.findIndex((task) => task.id === id);
    if (index >= 0) pending.splice(index, 1);
    emit();
  };
  promise.then(done, done);
  return promise;
}

const SERVER_SNAPSHOT: LoadingState = { active: false, label: "" };

export function useGlobalLoading(): LoadingState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => snapshot,
    () => SERVER_SNAPSHOT,
  );
}
