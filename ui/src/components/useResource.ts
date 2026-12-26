import { useEffect, useState } from "react";
import { ApiError, asApiError } from "../errors";

type Result<T> =
  | { phase: "loading" }
  | { phase: "ready"; value: T }
  | { phase: "failed"; error: ApiError };

/** Detach the old listener synchronously and never publish late successes or errors. */
export function subscribe<T>(
  load: (signal: AbortSignal) => Promise<T>,
  onValue: (value: T) => void,
  onError: (error: ApiError) => void,
): () => void {
  const controller = new AbortController();
  const { signal } = controller;
  // StrictMode immediately releases and reattaches an effect on first mount.
  queueMicrotask(() => {
    if (signal.aborted) return;
    void load(signal).then(
      (value) => { if (!signal.aborted) onValue(value); },
      (error: unknown) => {
        const failure = asApiError(error);
        if (!signal.aborted && failure.code !== "aborted") onError(failure);
      },
    );
  });
  return () => controller.abort();
}

export function useResource<T>(
  load: (signal: AbortSignal, refresh: boolean) => Promise<T>,
  onInvalidOwner?: (error: ApiError) => void,
) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Result<T>>({ phase: "loading" });
  useEffect(() => subscribe(
    (signal) => load(signal, attempt > 0),
    (value) => setResult({ phase: "ready", value }),
    (error) => {
      if (error.code === "owner_changed") onInvalidOwner?.(error);
      setResult({ phase: "failed", error });
    },
  ), [attempt, load, onInvalidOwner]);

  function retry() {
    setResult({ phase: "loading" });
    setAttempt((old) => old + 1);
  }

  return { result, retry };
}
