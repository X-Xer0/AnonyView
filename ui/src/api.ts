import type { PostResponseDTO, ProfileResponseDTO, RecentDTO, StoryResultDTO, TabName } from "../../shared/types";
import { isPostResponse, isProfileResponse, isRecent, isStoryResult } from "../../shared/validation";
import { browserHistory } from "./browserHistory";
import { apiUrl, hosted } from "./connection";
import { ApiError } from "./errors";

export interface Owner {
  username: string;
  userId: string;
}


export type HistoryChange =
  | { type: "visit"; username: string; revision: number }
  | { type: "clear" }
  | { type: "enable"; enabled: boolean };

// The local server enforces an 18-second budget including queue time and body reads.
const REQUEST_TIMEOUT_MS = hosted ? 30_000 : 20_000;
const handles = new Map<string, string>();
function registerMedia(body: unknown) {
  if (!hosted || !isRecord(body) || !isRecord(body.media)) return;
  for (const [url, handle] of Object.entries(body.media)) {
    if (typeof handle !== "string" || !/^[A-Za-z0-9_-]{32}$/.test(handle)) continue;
    handles.delete(url);
    handles.set(url, handle);
    if (handles.size > 2048) handles.delete(handles.keys().next().value ?? "");
  }
}
let cooldownUntil = 0;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function serverError(status: number, payload: unknown): ApiError {
  const error = isRecord(payload) && isRecord(payload.error) ? payload.error : {};
  const fallback = status === 429 ? "rate_limited" : status === 403 ? "denied" : status === 404 ? "not_found"
    : status >= 500 ? "temporary" : "bad_response";
  const code = typeof error.code === "string" ? error.code : fallback;
  const delay = error.retryAfterMs;
  const now = Date.now();
  const retryAt = typeof delay === "number" && Number.isSafeInteger(delay) && delay > 0 && delay <= 8.64e15 - now
    ? now + delay : null;
  if (code === "rate_limited" && retryAt) cooldownUntil = Math.max(cooldownUntil, retryAt);
  return new ApiError(code, retryAt);
}

async function getJson(path: string, caller?: AbortSignal, method = "GET"): Promise<unknown> {
  if (caller?.aborted) throw new ApiError("aborted");
  if (!path.startsWith("/api/recent") && cooldownUntil > Date.now()) {
    throw new ApiError("rate_limited", cooldownUntil);
  }
  const deadline = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const signal = caller ? AbortSignal.any([caller, deadline]) : deadline;
  let response: Response | undefined;
  try {
    response = await fetch(apiUrl(hosted ? "/api/read" : path), {
      ...(hosted ? {method:"POST", body:path} : {method}),
      signal, headers: { Accept: "application/json" },
      credentials: "omit", redirect: "error", referrerPolicy: "no-referrer",
    });
    const body: unknown = await response.json();
    signal.throwIfAborted();
    if (response.status !== 200) throw serverError(response.status, body);
    registerMedia(body);
    return body;
  } catch (error) {
    if (caller?.aborted) throw new ApiError("aborted");
    if (deadline.aborted || (error instanceof Error && error.name === "TimeoutError")) throw new ApiError("timeout");
    if (error instanceof ApiError) throw error;
    if (response && !response.ok) throw serverError(response.status, null);
    if (error instanceof SyntaxError) throw new ApiError("bad_response");
    throw new ApiError("network");
  }
}

function parameters(owner: Owner | null, refresh: boolean): URLSearchParams {
  const params = new URLSearchParams();
  if (owner) {
    params.set("owner", owner.userId);
    params.set("username", owner.username);
  }
  if (refresh) params.set("refresh", "1");
  return params;
}

export function mediaUrl(original: string): string {
  if (hosted) {
    const handle = handles.get(original);
    return handle ? apiUrl("/api/media?handle=" + handle) : "";
  }
  return original.length === 0 ? "" : apiUrl(`/api/media?u=${encodeURIComponent(original)}`);
}

export const api = {
  async profile(
    username: string,
    tab: TabName,
    request: { cursor: string | null; owner: string | null; refresh: boolean },
    signal: AbortSignal,
  ): Promise<ProfileResponseDTO> {
    const params = new URLSearchParams({ tab });
    if (request.cursor !== null) params.set("after", request.cursor);
    if (request.owner !== null) params.set("owner", request.owner);
    if (request.refresh) params.set("refresh", "1");
    const body = await getJson(`/api/profile/${encodeURIComponent(username)}?${params}`, signal);
    if (!isProfileResponse(body) || body.tab !== tab) throw new ApiError("bad_response");
    if (body.profile.username !== username || (request.owner !== null && body.profile.userId !== request.owner)) {
      throw new ApiError("owner_changed");
    }
    return body;
  },

  async post(code: string, kind: "post" | "reel", owner: Owner | null, signal: AbortSignal, refresh = false): Promise<PostResponseDTO> {
    const params = parameters(owner, refresh);
    params.set("kind", kind);
    const body = await getJson(`/api/post/${encodeURIComponent(code)}?${params}`, signal);
    if (!isPostResponse(body) || body.post.code !== code) throw new ApiError("bad_response");
    return body;
  },

  async story(owner: Owner, highlightId: string | null, signal: AbortSignal, refresh = false): Promise<StoryResultDTO> {
    const params = parameters(owner, refresh);
    if (!highlightId) params.delete("username");
    const resource = highlightId ? `highlight/${encodeURIComponent(highlightId)}` : `story/${encodeURIComponent(owner.username)}`;
    const body = await getJson(`/api/${resource}?${params}`, signal);
    if (!isStoryResult(body)) throw new ApiError("bad_response");
    return body;
  },

  async recent(signal?: AbortSignal, change?: HistoryChange): Promise<RecentDTO> {
    if (hosted) return browserHistory(signal, change);
    const path = "/api/recent";
    let body: unknown;
    switch (change?.type) {
      case "visit":
        body = await getJson(`${path}?username=${encodeURIComponent(change.username)}&revision=${change.revision}`, signal, "POST");
        break;
      case "enable":
        body = await getJson(`${path}?enabled=${Number(change.enabled)}`, signal, "PUT");
        break;
      case "clear":
        body = await getJson(path, signal, "DELETE");
        break;
      default:
        body = await getJson(path, signal);
    }
    if (!isRecent(body)) throw new ApiError("bad_response");
    return body;
  },
};
