import { describe, expect, it } from "vitest";
import {
  extractPageData,
  findMediaObject,
  mergeUserBlocks,
  timelineConnection,
  toMediaDetail,
  toPage,
  toProfile,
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
    expect(page.items).toHaveLength(2);
    expect(page.items[0]?.kind).toBe("image");
    expect(page.items[1]?.kind).toBe("reel");
    expect(page.endCursor).toBe("CURSOR1");
    expect(page.hasNextPage).toBe(true);
  });

  it("returns a partial empty page for a missing connection", () => {
    expect(toPage(null)).toEqual({ items: [], endCursor: null, hasNextPage: false, partial: true });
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
