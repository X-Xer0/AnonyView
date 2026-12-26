import { assertValidUsername } from "../../shared/input";
import type { RecentDTO } from "../../shared/types";
import type { HistoryChange } from "./api";

export const historyKey = "anonyview.recent.v1";
const day = 86_400_000;
type Visit = { username: string; time: number };
type Stored = { revision: number; enabled: boolean; visits: Visit[] };
const empty = (): Stored => ({ revision: 0, enabled: true, visits: [] });

function restore(raw: string | null, now: number): Stored {
  if (!raw) return empty();
  try {
    const entry: Stored = JSON.parse(raw);
    if (typeof entry.enabled !== "boolean" || !Number.isSafeInteger(entry.revision) ||
        entry.revision < 0 || !Array.isArray(entry.visits)) return empty();
    const visits: Visit[] = [];
    for (const item of entry.visits.slice(0,8)) {
      if (!entry.enabled || typeof item?.username !== "string" || !Number.isSafeInteger(item.time) ||
          item.time > now || now - item.time >= day || visits.some(v => v.username === item.username)) continue;
      if (assertValidUsername(item.username) === item.username) visits.push({ username: item.username, time: item.time });
    }
    return { enabled:entry.enabled, revision:entry.revision, visits };
  } catch { return empty(); }
}

// Synchronous read-modify-write performed under a browser-wide lock where supported.
export function editHistory(store: Pick<Storage,"getItem"|"setItem">, now: number, change?: HistoryChange): RecentDTO {
  const raw = store.getItem(historyKey);
  const state = restore(raw,now);
  if (change?.type === "clear" || change?.type === "enable") {
    state.revision++;
    if (change.type === "enable") state.enabled = change.enabled;
    if (change.type === "clear" || !state.enabled) state.visits = [];
  } else if (change?.type === "visit" && state.enabled && state.revision === change.revision) {
    const username = assertValidUsername(change.username);
    state.visits = [{ username, time:now }, ...state.visits.filter(v => v.username !== username)].slice(0,8);
  }
  const value = JSON.stringify(state);
  if (value !== raw && (raw || change)) store.setItem(historyKey,value);
  return { revision:state.revision, enabled:state.enabled, usernames:state.visits.map(v => v.username) };
}

export async function browserHistory(signal?: AbortSignal, change?: HistoryChange): Promise<RecentDTO> {
  const apply = () => {
    signal?.throwIfAborted();
    try { return editHistory(window.localStorage, Date.now(), change); }
    catch { return { usernames:[], enabled:false, revision:0 }; } // Never fall back to a shared store.
  };
  return navigator.locks ? navigator.locks.request(historyKey, apply) : apply();
}
