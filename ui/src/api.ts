import type {
  MediaDetailDTO,
  ProfileResponseDTO,
  StoryResultDTO,
  TabName,
} from "../../shared/types";

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

const REQUEST_TIMEOUT_MS = 20000;

function combinedSignal(caller: AbortSignal | undefined): AbortSignal {
  const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  return caller !== undefined ? AbortSignal.any([caller, timeout]) : timeout;
}

async function getJson<T>(url: string, callerSignal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { headers: { Accept: "application/json" }, signal: combinedSignal(callerSignal) });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      if (callerSignal?.aborted) throw new ApiError("aborted", "Request cancelled.", 499);
      throw new ApiError("timeout", "The local server took too long to respond.", 0);
    }
    throw new ApiError("network", `Could not reach the local server: ${err instanceof Error ? err.message : String(err)}`, 0);
  }
  const body = (await res.json().catch(() => null)) as unknown;
  if (!res.ok) {
    const shaped = body as { error?: { code?: string; message?: string } } | null;
    throw new ApiError(shaped?.error?.code ?? "server_error", shaped?.error?.message ?? `Server returned HTTP ${res.status}.`, res.status);
  }
  return body as T;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function malformed(what: string): ApiError {
  return new ApiError("server_error", `The server returned an unexpected ${what} response.`, 502);
}

function isProfileResponse(v: unknown): v is ProfileResponseDTO {
  return (
    isRecord(v) &&
    isRecord(v["profile"]) &&
    isRecord(v["page"]) &&
    Array.isArray(v["page"]["items"]) &&
    typeof v["tab"] === "string" &&
    typeof v["source"] === "string"
  );
}

function isPostResponse(v: unknown): v is { post: MediaDetailDTO } {
  return isRecord(v) && isRecord(v["post"]) && Array.isArray(v["post"]["items"]) && typeof v["post"]["code"] === "string";
}

function isStoryResult(v: unknown): v is StoryResultDTO {
  return (
    isRecord(v) &&
    ((v["available"] === true && Array.isArray(v["items"])) || (v["available"] === false && typeof v["reason"] === "string"))
  );
}

async function getProfile(username: string, tab: TabName, after: string | null, signal?: AbortSignal): Promise<ProfileResponseDTO> {
  const params = new URLSearchParams({ tab });
  if (after !== null) params.set("after", after);
  const body = await getJson<unknown>(`/api/profile/${encodeURIComponent(username)}?${params.toString()}`, signal);
  if (!isProfileResponse(body)) throw malformed("profile");
  return body;
}

async function getPost(code: string, kind: "post" | "reel", signal?: AbortSignal): Promise<MediaDetailDTO> {
  const body = await getJson<unknown>(`/api/post/${encodeURIComponent(code)}?kind=${kind}`, signal);
  if (!isPostResponse(body)) throw malformed("post");
  return body.post;
}

async function getStoryResult(url: string, signal?: AbortSignal): Promise<StoryResultDTO> {
  const body = await getJson<unknown>(url, signal);
  if (!isStoryResult(body)) throw malformed("story");
  return body;
}

export const LOGIN_DISABLED = "Anonymous viewer — login actions are disabled.";

/** Route Instagram CDN media through the local proxy. Signed links expire; the proxy streams and caches them. */
export function mediaUrl(original: string): string {
  return original.length === 0 ? "" : `/api/media?u=${encodeURIComponent(original)}`;
}

export const api = {
  profile(username: string, tab: TabName, after: string | null, signal?: AbortSignal): Promise<ProfileResponseDTO> {
    return getProfile(username, tab, after, signal);
  },
  post(code: string, kind: "post" | "reel", signal?: AbortSignal): Promise<MediaDetailDTO> {
    return getPost(code, kind, signal);
  },
  story(username: string, signal?: AbortSignal): Promise<StoryResultDTO> {
    return getStoryResult(`/api/story/${encodeURIComponent(username)}`, signal);
  },
  highlight(id: string, signal?: AbortSignal): Promise<StoryResultDTO> {
    return getStoryResult(`/api/highlight/${encodeURIComponent(id)}`, signal);
  },
  async recent(signal?: AbortSignal): Promise<string[]> {
    const body = await getJson<unknown>("/api/recent", signal);
    if (!isRecord(body) || !Array.isArray(body["usernames"])) throw malformed("recent");
    return (body["usernames"] as unknown[]).filter((u): u is string => typeof u === "string");
  },
};
