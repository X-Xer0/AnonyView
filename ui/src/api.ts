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

async function getJson<T>(url: string): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { headers: { Accept: "application/json" } });
  } catch (err) {
    throw new ApiError("network", `Could not reach the local server: ${err instanceof Error ? err.message : String(err)}`, 0);
  }
  const body = (await res.json().catch(() => null)) as unknown;
  if (!res.ok) {
    const shaped = body as { error?: { code?: string; message?: string } } | null;
    throw new ApiError(shaped?.error?.code ?? "server_error", shaped?.error?.message ?? `Server returned HTTP ${res.status}.`, res.status);
  }
  return body as T;
}

export const LOGIN_DISABLED = "Anonymous viewer — login actions are disabled.";

/** Route Instagram CDN media through the local proxy. Signed links expire; the proxy streams and caches them. */
export function mediaUrl(original: string): string {
  return original.length === 0 ? "" : `/api/media?u=${encodeURIComponent(original)}`;
}

export const api = {
  profile(username: string, tab: TabName, after: string | null): Promise<ProfileResponseDTO> {
    const params = new URLSearchParams({ tab });
    if (after !== null) params.set("after", after);
    return getJson<ProfileResponseDTO>(`/api/profile/${encodeURIComponent(username)}?${params.toString()}`);
  },
  post(code: string, kind: "post" | "reel"): Promise<MediaDetailDTO> {
    return getJson<{ post: MediaDetailDTO }>(`/api/post/${encodeURIComponent(code)}?kind=${kind}`).then((r) => r.post);
  },
  story(username: string): Promise<StoryResultDTO> {
    return getJson<StoryResultDTO>(`/api/story/${encodeURIComponent(username)}`);
  },
  highlight(id: string): Promise<StoryResultDTO> {
    return getJson<StoryResultDTO>(`/api/highlight/${encodeURIComponent(id)}`);
  },
  recent(): Promise<string[]> {
    return getJson<{ usernames: string[] }>("/api/recent").then((r) => r.usernames);
  },
};
