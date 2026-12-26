import { describe, expect, it } from "vitest";
import { formatCount, formatDate } from "./format";

describe("formatCount", () => {
  const cases: Array<[number | null, string]> = [
    [null, "—"],
    [Number.NaN, "—"],
    [Number.POSITIVE_INFINITY, "—"],
    [0, "0"],
    [999, "999"],
    [1000, "1K"],
    [1500, "1.5K"],
    [999999, "1M"],
    [1200000, "1.2M"],
    [2500000000, "2.5B"],
    [1000000000000, "1T"],
    [-1500, "—"],
    [12.9, "—"],
  ];
  for (const [input, expected] of cases) {
    it(`formats ${String(input)} as ${expected}`, () => {
      expect(formatCount(input)).toBe(expected);
    });
  }
});

describe("formatDate", () => {
  it("rejects null, zero, NaN and negative values instead of printing Invalid Date", () => {
    expect(formatDate(null)).toBe("");
    expect(formatDate(0)).toBe("");
    expect(formatDate(Number.NaN)).toBe("");
    expect(formatDate(-5)).toBe("");
  });

  it("formats real unix seconds", () => {
    expect(formatDate(1760000000)).toContain("2025");
  });
});

describe("accessible labels", () => {
  it("hides absent stats and uses a singular label for one", async () => {
    const { tileLabel } = await import("./format");
    const label = tileLabel({ kind: "image", code: "NOT_A_LABEL", thumbnailUrl: "", permalink: "",
      takenAt: null, likeCount:1, commentCount:null, carouselCount:null }, 2);
    expect(label).toBe("Open image 3, 1 like");
  });
  it("does not convert extreme timestamps or unsafe counts", () => {
    expect(formatDate(Number.MAX_SAFE_INTEGER)).toBe("");
    expect(formatDate(999_999_999)).toBe("");
    expect(formatCount(Number.MAX_SAFE_INTEGER+1)).toBe("—");
  });
});
