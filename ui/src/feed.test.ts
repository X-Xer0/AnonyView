import { describe, expect, it } from "vitest";
import type { ProfileResponseDTO, TabName } from "../../shared/types";
import { initialFeed, reduceFeed, type Feed } from "./feed";
import { ApiError } from "./errors";

const meta = { fetchedAt: 1760000000000, stale: false, source: "fixture" } as const;
export function page(codes: string[], cursor: string | null, tab: TabName = "posts"): ProfileResponseDTO {
  return {
    profile: {
      username: "alice", userId: "1", pageId: "1", fullName: "", biography: "", profilePicUrl: "",
      isVerified: false, followers: null, following: null, mediaCount: null,
      hasStory: false, storyStatus: "unknown", highlights: [], highlightsPartial: false,
      isPrivate: false, visibility: "public",
    },
    page: {
      items: codes.map((code) => ({
        code, kind: "image", thumbnailUrl: "", permalink: "", takenAt: null,
        likeCount: null, commentCount: null, carouselCount: null,
      })),
      hasNextPage: cursor !== null, endCursor: cursor, partial: false, rejected: 0,
      continuation: cursor === null ? "end" : "more",
    },
    source: "fixture", stale: false, profileMeta: meta, pageMeta: meta, tab,
  };
}

function success(feed: Feed, result: ProfileResponseDTO) {
  if (!feed.request) throw Error("Expected pending request");
  return reduceFeed(feed, { type: "success", request: feed.request, result });
}
function failure(feed: Feed, code = "network") {
  if (!feed.request) throw Error("Expected pending request");
  return reduceFeed(feed, { type: "failure", request: feed.request, error: new ApiError(code) });
}
const first = () => success(initialFeed("posts"), page(["a", "a", "b"], "A"));
const observe = (feed: Feed) => reduceFeed(feed, { type: "observe" });

describe("feed lifetime", () => {
  it("deduplicates even a same-frame observer callback and pauses after an append error", () => {
    const loading = observe(first());
    expect(loading.phase).toBe("appending");
    expect(observe(loading)).toBe(loading);
    const failed = failure(loading);
    expect(failed.phase).toBe("retryable");
    expect(observe(failed)).toBe(failed);
    const retry = reduceFeed(failed, { type: "manual" });
    expect(retry.request).toMatchObject({ cursor: "A", owner: "1" });
    const complete = success(retry, page(["b", "c", "c"], null));
    expect(complete.items.map((p) => p.code)).toEqual(["a", "b", "c"]);
    expect(complete.phase).toBe("exhausted");
    expect(observe(complete)).toBe(complete);
  });

  it("switches tabs during append, ignoring old work and isolating failed switches", () => {
    const loading = observe(first());
    if (!loading.request) throw Error("Expected append");
    const reels = reduceFeed(loading, { type: "tab", tab: "reels" });
    expect(reels.request?.cursor).toBeNull();
    expect(reels.items).toHaveLength(0);
    const failed = failure(reels);
    expect(reduceFeed(failed, { type: "success", request: loading.request, result: page(["gone"], "B") })).toBe(failed);
    expect(reduceFeed(failed, { type: "manual" }).request?.cursor).toBeNull();
    const back = reduceFeed(failed, { type: "tab", tab: "posts" });
    expect(observe(success(back, page(["new"], "Z"))).request?.cursor).toBe("Z");
  });

  it("suspends append on viewer open, ignores late failures and permits manual continuation", () => {
    const loading = observe(first());
    if (!loading.request) throw Error("Expected append");
    const stopped = reduceFeed(loading, { type: "suspend" });
    expect(stopped.request).toBeNull();
    expect(reduceFeed(stopped, { type: "failure", request: loading.request, error: new ApiError("denied") })).toBe(stopped);
    expect(reduceFeed(stopped, { type: "manual" }).request?.cursor).toBe("A");
  });

  it("handles empty, repeating, cyclic and sparse continuation explicitly", () => {
    expect(success(observe(first()), page([], "A")).phase).toBe("incomplete");
    const sparse = success(observe(first()), page(["b"], "B"));
    expect(observe(sparse)).toBe(sparse);
    const next = reduceFeed(sparse, { type: "manual" });
    expect(next.request?.cursor).toBe("B");
    const cycle = success(next, page(["c"], "A"));
    expect(cycle.phase).toBe("incomplete");
    expect(observe(cycle)).toBe(cycle);
  });

  it("limits automatic pages and retains earlier stale and partial warnings", () => {
    const stale = page(["first"], "A");
    stale.pageMeta = { ...meta, stale: true, source: "cache" };
    stale.stale = stale.page.partial = true;
    let state = success(initialFeed("posts"), stale);
    for (let i = 0; i < 3; i++) state = success(observe(state), page([String(i)], String(i)));
    expect(observe(state)).toBe(state);
    expect(state.partial).toBe(true);
    expect(state.staleSince).toBe(meta.fetchedAt);
    expect(reduceFeed(state, { type: "manual" }).request?.cursor).toBe("2");
  });

  it("detaches media on changed owner, denial, and unknown visibility", () => {
    const changed = page(["x"], null);
    changed.profile.userId = "2";
    const unknown = page(["x"], null);
    unknown.profile.visibility = "unknown";
    for (const result of [success(observe(first()), changed), success(observe(first()), unknown), failure(observe(first()), "denied")]) {
      expect(result.items).toEqual([]);
      expect(result.phase).toBe("denied");
      expect(observe(result)).toBe(result);
    }
  });

  it("does not dispatch for Tagged, including a direct route", () => {
    expect(initialFeed("tagged").request).toBeNull();
    expect(reduceFeed(first(), { type: "tab", tab: "tagged" }).request).toBeNull();
  });
});
