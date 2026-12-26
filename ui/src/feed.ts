import type { MediaSummary, ProfileDTO, ProfileResponseDTO, Provenance, TabName } from "../../shared/types";
import { ApiError } from "./errors";

interface Request {
  cursor: string | null;
  owner: string | null;
  refresh: boolean;
}

type Pending = { phase: "initial" | "appending"; request: Request; error: null };
type Settled = { phase: "ready" | "exhausted" | "unsupported"; request: null; error: null };
type Failure = { phase: "retryable" | "incomplete" | "denied"; request: null; error: ApiError };

export type Feed = (Pending | Settled | Failure) & {
  tab: TabName;
  profile: ProfileDTO | null;
  profileMeta: Provenance | null;
  pages: Provenance[];
  items: MediaSummary[];
  codes: ReadonlySet<string>;
  visited: ReadonlySet<string>;
  cursor: string | null;
  autoRemaining: number;
  partial: boolean;
  staleSince: number | null;
  retry: Request | null;
};

type Action =
  | { type: "tab"; tab: TabName }
  | { type: "invalidOwner"; error: ApiError }
  | { type: "manual" | "refresh" | "observe" | "suspend" }
  | { type: "failure"; request: Request; error: ApiError }
  | { type: "success"; request: Request; result: ProfileResponseDTO };

const AUTO_PAGES = 3;

function firstRequest(refresh = false): Request {
  return { cursor: null, owner: null, refresh };
}

export function initialFeed(tab: TabName): Feed {
  const initial: Pending | Settled = tab === "tagged"
    ? { phase: "unsupported", request: null, error: null }
    : { phase: "initial", request: firstRequest(), error: null };
  return {
    ...initial, tab, profile: null, profileMeta: null, pages: [], items: [],
    codes: new Set(), visited: new Set(), cursor: null, autoRemaining: AUTO_PAGES,
    staleSince: null, partial: false, retry: null,
  };
}

function deny(tab: TabName, error: ApiError): Feed {
  return { ...initialFeed(tab), phase: "denied", request: null, error };
}

function commit(state: Feed, request: Request, result: ProfileResponseDTO): Feed {
  const { page, profile, profileMeta, pageMeta } = result;
  if (result.tab !== state.tab || (request.owner !== null && request.owner !== profile.userId)) {
    return deny(state.tab, new ApiError("owner_changed"));
  }
  if (profile.visibility !== "public" || profile.isPrivate || page.continuation === "denied") {
    const blocked = deny(state.tab, new ApiError("denied"));
    return profile.visibility === "private" ? { ...blocked, profile, profileMeta } : blocked;
  }
  const previous = request.cursor === null ? initialFeed(state.tab) : state;
  const visited = new Set(previous.visited);
  if (request.cursor !== null) visited.add(request.cursor);
  const cycle = page.endCursor !== null && visited.has(page.endCursor);
  const codes = new Set(previous.codes);
  const fresh = page.items.filter(({ code }) => {
    if (codes.has(code)) return false;
    codes.add(code);
    return true;
  });
  const highlights = new Map(profile.highlights.map((highlight) => [highlight.id, highlight]));
  const pages = [...previous.pages, pageMeta];
  const stale = [profileMeta, ...pages].filter((meta) => meta.stale);
  const next = {
    ...previous,
    profile: { ...profile, highlights: [...highlights.values()] },
    profileMeta, pages, codes, visited,
    items: previous.items.concat(fresh),
    partial: previous.partial || page.partial || page.rejected > 0,
    staleSince: stale.length > 0 ? Math.min(...stale.map((m) => m.fetchedAt)) : null,
    autoRemaining: fresh.length === 0 ? 0 : previous.autoRemaining,
    request: null, retry: null, error: null, cursor: null,
  };
  if (cycle || page.continuation === "unknown" || (page.continuation === "more" && !page.endCursor)) {
    return { ...next, phase: "incomplete", error: new ApiError("invalid_cursor"), partial: true };
  }
  if (page.continuation === "end") return { ...next, phase: "exhausted" };
  return { ...next, phase: "ready", cursor: page.endCursor };
}

/** A request object doubles as a generation token, including retries of the same cursor. */
export function reduceFeed(state: Feed, action: Action): Feed {
  switch (action.type) {
    case "invalidOwner":
      return deny(state.tab, action.error);
    case "tab":
      if (action.tab === state.tab) return state;
      return { ...initialFeed(action.tab), profile: state.profile, profileMeta: state.profileMeta };
    case "refresh":
      if (state.tab === "tagged" || state.phase === "denied" || state.request !== null) return state;
      return { ...state, phase: "initial", request: firstRequest(true), error: null, retry: null };
    case "observe":
    case "manual": {
      if (action.type === "manual" && state.retry) {
        return {
          ...state, phase: state.retry.cursor === null ? "initial" : "appending",
          request: { ...state.retry }, error: null, retry: null,
        };
      }
      if (state.phase !== "ready" || state.cursor === null || !state.profile) return state;
      if (action.type === "observe" && state.autoRemaining === 0) return state;
      return {
        ...state, phase: "appending",
        request: { cursor: state.cursor, owner: state.profile.userId, refresh: false },
        autoRemaining: action.type === "manual" ? AUTO_PAGES : state.autoRemaining - 1,
      };
    }
    case "suspend":
      if (state.phase !== "appending") return state;
      return { ...state, phase: "ready", request: null, autoRemaining: 0 };
    case "success":
      return action.request === state.request ? commit(state, action.request, action.result) : state;
    case "failure": {
      const { error, request } = action;
      if (request !== state.request) return state;
      if (error.denied) return deny(state.tab, error);
      if (error.retryable) return { ...state, phase: "retryable", error, retry: request, request: null };
      return { ...state, phase: "incomplete", request: null, cursor: null, partial: true, error };
    }
  }
}
