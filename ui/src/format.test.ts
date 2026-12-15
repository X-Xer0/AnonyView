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
    [-1500, "-1.5K"],
    [12.9, "12"],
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
