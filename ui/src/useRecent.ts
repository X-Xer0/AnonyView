import { useCallback, useEffect, useRef, useState } from "react";
import type { RecentDTO } from "../../shared/types";
import { historyKey } from "./browserHistory";
import { api } from "./api";
import { ApiError, asApiError } from "./errors";

type Change =
  | { type: "load" }
  | { type: "visit"; username: string }
  | { type: "clear" }
  | { type: "enable"; enabled: boolean };

/** Queue edits in visit order. The server revision fences older tabs after a clear. */
export function useRecent() {
  const [history, setHistory] = useState<RecentDTO | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(true);
  const current = useRef<RecentDTO | null>(null);
  const queue = useRef(Promise.resolve());
  const pending = useRef(0);
  const controller = useRef<AbortController | null>(null);

  const change = useCallback((action: Change) => {
    const signal = controller.current?.signal;
    if (!signal || signal.aborted) return;
    pending.current++;
    setBusy(true);
    queue.current = queue.current.then(async () => {
      try {
        if (signal.aborted) return;
        let next: RecentDTO;
        if (action.type === "visit") {
          const list = current.current ?? await api.recent(signal);
          next = list.enabled ? await api.recent(signal, { ...action, revision: list.revision }) : list;
        } else {
          next = await api.recent(signal, action.type === "load" ? undefined : action);
        }
        if (signal.aborted) return;
        current.current = next;
        setHistory(next);
        setError(null);
      } catch (cause) {
        if (!signal.aborted) setError(asApiError(cause));
      } finally {
        pending.current--;
        if (!signal.aborted && pending.current === 0) setBusy(false);
      }
    });
  }, []);

  useEffect(() => {
    const active = new AbortController();
    controller.current = active;
    change({ type: "load" });
    const reload = (event: StorageEvent) => {
      if (event.key === historyKey || event.key === null) change({type:"load"});
    };
    window.addEventListener("storage", reload);
    return () => { window.removeEventListener("storage",reload); active.abort(); };
  }, [change]);

  const visit = useCallback((username: string) => change({ type: "visit", username }), [change]);
  return { history, busy, error, visit, change };
}
