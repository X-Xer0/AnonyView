import { describe, expect, it } from "vitest";
import {
  candidateWidth,
  extractPageData,
  findMediaObject,
  storyContent,
  mergeUserBlocks,
  timelineConnection,
  toMediaDetail,
  toPage,
  toProfile,
  type Obj,
} from "./normalize.js";

function scriptJson(payload: unknown): string {
  return `<html><head><script type="application/json" data-sjs="1">${JSON.stringify(payload)}</script></head></html>`;
}

function bbox(data: unknown): unknown {
  return { __bbox: { result: { data } } };
}

const timelineNode = {
  __typename: "XIGPolarisImageMedia",
  code: "ABC123",
  display_uri: "https://scontent.cdninstagram.com/x.jpg",
  media_type: 1,
  product_type: "feed",
  like_count: 7,
  comment_count: 2,
  taken_at: 1760000000,
};

const reelNode = {
  __typename: "XIGPolarisVideoMedia",
  code: "REEL1",
  display_uri: "https://scontent.cdninstagram.com/y.jpg",
  media_type: 2,
  product_type: "clips",
  video_versions: [
    { url: "https://scontent.cdninstagram.com/small.mp4", width: 360, height: 640 },
    { url: "https://scontent.cdninstagram.com/big.mp4", width: 1080, height: 1920 },
  ],
};

const userBlock = {
  xig_user_by_username: {
    id: "528817151",
    pk: "528817151",
    username: "nasa",
    full_name: "NASA",
    biography: "Space agency",
    profile_pic_url: "https://scontent.cdninstagram.com/avatar.jpg",
    follower_count: 1000,
    following_count: 10,
    media_count: 500,
    is_private: false,
    is_verified: true,
    latest_reel_media: 1796837765,
    lox_highlights_connection: {
      edges: [
        {
          node: {
            id: "1790001",
            title: "Trips",
            cover_media_cropped_thumbnail_url: "https://scontent.cdninstagram.com/cover.jpg",
            __typename: "XIGHighlightReel",
          },
        },
      ],
    },
  },
};

describe("extractPageData", () => {
  it("extracts __bbox result data from json scripts", () => {
    const html = scriptJson(bbox(userBlock));
    const datas = extractPageData(html);
    expect(datas).toHaveLength(1);
    expect(mergeUserBlocks(datas)["username"]).toBe("nasa");
  });

  it("matches script tags with attributes before type", () => {
    const html = `<script id="envjson" type="application/json" nonce="abc">${JSON.stringify(bbox(userBlock))}</script>`;
    expect(extractPageData(html)).toHaveLength(1);
  });

  it("ignores malformed script blocks without throwing", () => {
    const html = `<script type="application/json">{not json</script>`;
    expect(extractPageData(html)).toEqual([]);
  });

  it("never throws on arbitrary strings", () => {
    for (const s of ["", "<html>", "<script type=\"application/json\">[]</script>", "{}"]) {
      expect(Array.isArray(extractPageData(s))).toBe(true);
    }
  });
});

describe("toProfile", () => {
  it("maps counts, story flag, and highlights", () => {
    const user = mergeUserBlocks([userBlock]);
    const profile = toProfile(user);
    expect(profile.username).toBe("nasa");
    expect(profile.followers).toBe(1000);
    expect(profile.hasStory).toBe(true);
    expect(profile.highlights).toEqual([
      { id: "1790001", title: "Trips", coverUrl: "https://scontent.cdninstagram.com/cover.jpg" },
    ]);
  });

  it("tolerates missing fields", () => {
    const profile = toProfile({});
    expect(profile.username).toBe("");
    expect(profile.followers).toBeNull();
    expect(profile.highlights).toEqual([]);
  });
});

describe("toPage", () => {
  it("maps timeline edges and page info", () => {
    const conn = {
      edges: [{ node: timelineNode }, { node: reelNode }, { node: { code: "NOPE" } }],
      page_info: { end_cursor: "CURSOR1", has_next_page: true },
    };
    const page = toPage(conn);
    expect(page.items).toHaveLength(3);
    expect(page.items[2]?.thumbnailUrl).toBe("");
    expect(page.partial).toBe(true);
    expect(page.items[0]?.kind).toBe("image");
    expect(page.items[1]?.kind).toBe("reel");
    expect(page.endCursor).toBe("CURSOR1");
    expect(page.hasNextPage).toBe(true);
  });

  it("returns a partial empty page for a missing connection", () => {
    expect(toPage(null)).toEqual({ items: [], endCursor: null, hasNextPage: false, continuation: "unknown", rejected: 0, partial: true });
  });

  it("finds the timeline connection on the second user block", () => {
    const datas = [
      userBlock,
      { node: { id: "528817151", pk: "528817151", polaris_ordered_timeline_connection: { edges: [{ node: timelineNode }], page_info: { end_cursor: null, has_next_page: false } } } },
    ];
    const user = mergeUserBlocks(datas);
    const page = toPage(timelineConnection(datas, user));
    expect(page.items).toHaveLength(1);
  });
});

describe("toMediaDetail", () => {
  it("picks the largest video version", () => {
    const detail = toMediaDetail(reelNode);
    expect(detail.kind).toBe("reel");
    expect(detail.items[0]?.url).toBe("https://scontent.cdninstagram.com/big.mp4");
  });

  it("reads caption objects and carousel children", () => {
    const node = {
      __typename: "XIGPolarisCarouselMedia",
      code: "CAR1",
      media_type: 8,
      caption: { text: "hello carousel" },
      like_count: 5,
      comment_count: 1,
      carousel_media: [
        { media_type: 1, image_versions2: { candidates: [{ url: "https://scontent.cdninstagram.com/a.jpg", width: 1080, height: 810 }] } },
        { media_type: 2, video_versions: [{ url: "https://scontent.cdninstagram.com/b.mp4", width: 1080, height: 1920 }] },
      ],
    };
    const detail = toMediaDetail(node);
    expect(detail.kind).toBe("carousel");
    expect(detail.caption).toBe("hello carousel");
    expect(detail.items.map((i) => i.type)).toEqual(["image", "video"]);
  });

  it("finds the media object inside nested page data", () => {
    const datas = [{ xig_media: { deep: [reelNode] } }];
    expect(findMediaObject(datas)?.["code"]).toBe("REEL1");
  });
});

describe("logged-out rendition choice", () => {
  const cdn = (stp: string): string => `https://scontent.cdninstagram.com/x.jpg?stp=${stp}&_nc_cat=1`;

  it("parses width from the stp size segment when the field is absent", () => {
    expect(candidateWidth(cdn("dst-jpg_e35_s1080x1080_tt6"), undefined)).toBe(1080);
    expect(candidateWidth(cdn("dst-jpg_e35_p720x720_tt6"), undefined)).toBe(720);
    expect(candidateWidth(cdn("dst-jpg_e35_tt6"), undefined)).toBeNull();
    expect(candidateWidth(cdn("dst-jpg_e35_s150x150_tt6"), 640)).toBe(640);
  });

  it("picks the original rendition, not the last 150px candidate", () => {
    const node = {
      __typename: "XIGPolarisImageMedia",
      code: "IMG1",
      media_type: 1,
      image_versions2: {
        candidates: [
          { url: cdn("dst-jpg_e35_tt6") },
          { url: cdn("dst-jpg_e35_s1080x1080_tt6") },
          { url: cdn("dst-jpg_e35_s640x640_tt6") },
          { url: cdn("dst-jpg_e35_s150x150_tt6") },
        ],
      },
    };
    const detail = toMediaDetail(node);
    expect(detail.items[0]?.url).toBe(cdn("dst-jpg_e35_tt6"));
  });

  it("picks the largest sized rendition when no original exists", () => {
    const node = {
      __typename: "XIGPolarisImageMedia",
      code: "IMG2",
      media_type: 1,
      image_versions2: {
        candidates: [
          { url: cdn("dst-jpg_e35_s320x320_tt6") },
          { url: cdn("c0.138.1074.1074a_dst-jpg_e35_s1080x1080_tt6") },
          { url: cdn("dst-jpg_e35_s1080x1080_tt6") },
        ],
      },
    };
    const detail = toMediaDetail(node);
    expect(detail.items[0]?.url).toBe(cdn("dst-jpg_e35_s1080x1080_tt6"));
  });
});

describe("storyContent", () => {
  it("maps video and image items and skips empty ones", () => {
    const payload = {
      reels: {
        "highlight:42": {
          items: [
            {
              pk: "1",
              media_type: 2,
              taken_at: 1760000000,
              image_versions2: { candidates: [{ url: "https://scontent.cdninstagram.com/p.jpg", width: 640, height: 1136 }] },
              video_versions: [{ url: "https://scontent.cdninstagram.com/v.mp4", width: 720, height: 1280 }],
            },
            {
              pk: "2",
              media_type: 1,
              taken_at: 1760000100,
              image_versions2: { candidates: [{ url: "https://scontent.cdninstagram.com/i.jpg", width: 1080, height: 1920 }] },
            },
            { pk: "3", media_type: 1 },
          ],
        },
      },
    };
    const result = storyContent(payload, "highlight:42");
    const items = result?.available ? result.items : [];
    expect(items).toHaveLength(2);
    expect(items[0]).toEqual({ type: "video", url: "https://scontent.cdninstagram.com/v.mp4", takenAt: 1760000000 });
    expect(items[1]?.type).toBe("image");
  });

  it("returns empty for missing reels without throwing", () => {
    expect(storyContent({}, "highlight:1")).toBeNull();
    expect(storyContent(null, "highlight:1")).toBeNull();
    expect(storyContent({ reels: {} }, "42")).toBeNull();
  });
});

describe("audit hardening", () => {
  it("mergeUserBlocks ignores blocks for a different username", () => {
    const victim = { xig_user_by_username: { id: "1", pk: "1", username: "victim", follower_count: 5 } };
    const other = { xig_user_by_username: { id: "2", pk: "2", username: "other", is_private: true } };
    const merged = mergeUserBlocks([victim, other], "victim");
    expect(merged["username"]).toBe("victim");
    expect(merged["id"]).toBe("1");
    expect(merged["is_private"]).toBeUndefined();
  });

  it("toProfile falls back pageId to pk, parses numeric strings, treats 1 as private", () => {
    const profile = toProfile({
      pk: "123",
      username: "someone",
      follower_count: "4500",
      is_private: 1,
      profile_pic_url: "https://scontent.cdninstagram.com/sd.jpg",
      profile_pic_url_hd: "https://scontent.cdninstagram.com/hd.jpg",
    });
    expect(profile.pageId).toBe("123");
    expect(profile.followers).toBe(4500);
    expect(profile.isPrivate).toBe(true);
    expect(profile.profilePicUrl).toContain("hd.jpg");
  });

  it("toProfile keeps numeric highlight ids", () => {
    const profile = toProfile({
      username: "someone",
      is_private: false,
      lox_highlights_connection: {
        edges: [{ node: { id: 1790001, title: "T", cover_media_thumbnail_url: "https://scontent.cdninstagram.com/c.jpg" } }],
      },
    });
    expect(profile.highlights).toEqual([{ id: "1790001", title: "T", coverUrl: "https://scontent.cdninstagram.com/c.jpg" }]);
  });

  it("toPage reports partial for malformed connections and reel permalinks use /reel/", () => {
    expect(toPage({}).partial).toBe(true);
    const page = toPage({ edges: [{ node: reelNode }], page_info: {} });
    expect(page.items[0]?.permalink).toBe("https://www.instagram.com/reel/REEL1/");
  });

  it("findMediaObject prefers the exact code and searches deeper than 8 levels", () => {
    let deep: Obj = reelNode;
    for (let i = 0; i < 12; i++) deep = { layer: [deep] };
    expect(findMediaObject([deep], "REEL1")?.["code"]).toBe("REEL1");
    const datas: Obj[] = [{ wrong: { ...reelNode, code: "WRONG1" } }, { right: reelNode }];
    expect(findMediaObject(datas, "REEL1")?.["code"]).toBe("REEL1");
    expect(findMediaObject(datas, "MISSING99")).toBeNull();
  });

  it("normalises millisecond taken_at to seconds", () => {
    const detail = toMediaDetail({ ...timelineNode, taken_at: 1760000000000 });
    expect(detail.takenAt).toBe(1760000000);
  });

  it("extracts single-quoted application/json scripts", () => {
    const html = `<script type='application/json'>${JSON.stringify(bbox(userBlock))}</script>`;
    expect(extractPageData(html)).toHaveLength(1);
  });
});

describe("no-crash property sweep", () => {
  it("normalisers survive mutated JSON", () => {
    const seeds: unknown[] = [timelineNode, reelNode, userBlock, null, 42, "text", [1, 2], { a: [null] }];
    let state = 1234567;
    const rand = (): number => {
      state = (state * 1103515245 + 12345) % 2147483648;
      return state / 2147483648;
    };
    const mutate = (value: unknown): unknown => {
      if (Array.isArray(value)) return value.map(mutate);
      if (typeof value === "object" && value !== null) {
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(value)) {
          out[k] = rand() > 0.75 ? null : mutate(v);
        }
        return out;
      }
      return rand() > 0.85 ? 42 : value;
    };
    for (let i = 0; i < 200; i++) {
      const seed = seeds[Math.floor(rand() * seeds.length)];
      const mutated = mutate(JSON.parse(JSON.stringify(seed ?? null)) as unknown);
      if (typeof mutated === "object" && mutated !== null && !Array.isArray(mutated)) {
        const obj = mutated as Record<string, unknown>;
        toMediaDetail(obj);
        toProfile(obj);
        toPage(obj);
      }
      extractPageData(`<script type="application/json">${JSON.stringify(mutated ?? null)}</script>`);
    }
  });
});
