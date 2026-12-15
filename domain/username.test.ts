import { describe, expect, it } from "vitest";
import { InputError, parseInput } from "./username.js";

describe("parseInput profiles", () => {
  it("accepts a plain username", () => {
    expect(parseInput("nasa")).toEqual({ kind: "profile", username: "nasa" });
  });

  it("strips @ and lowercases", () => {
    expect(parseInput("@NASA")).toEqual({ kind: "profile", username: "nasa" });
  });

  it("accepts a full profile URL with tracking query", () => {
    expect(parseInput("https://www.instagram.com/Nasa/?utm_source=ig")).toEqual({
      kind: "profile",
      username: "nasa",
    });
  });

  it("accepts a bare instagram.com URL", () => {
    expect(parseInput("instagram.com/nasa/reels/")).toEqual({ kind: "profile", username: "nasa" });
  });

  it("maps a stories URL to its profile", () => {
    expect(parseInput("https://www.instagram.com/stories/nasa/17900000000000001/")).toEqual({
      kind: "profile",
      username: "nasa",
    });
  });
});

describe("parseInput posts and reels", () => {
  it("parses a post URL", () => {
    expect(parseInput("https://www.instagram.com/p/AbC123_-x/")).toEqual({ kind: "post", code: "AbC123_-x" });
  });

  it("parses a reel URL", () => {
    expect(parseInput("https://www.instagram.com/reel/AbC123_-x/?igsh=abc")).toEqual({
      kind: "reel",
      code: "AbC123_-x",
    });
  });
});

describe("parseInput rejections", () => {
  const bad: Array<[string, string]> = [
    ["", "Enter a username"],
    ["   ", "Enter a username"],
    ["explore", "not a profile"],
    ["https://example.com/nasa/", "Only instagram.com"],
    ["bad..name", "Dots cannot"],
    [".lead", "Dots cannot"],
    ["trail.", "Dots cannot"],
    ["has space", "plain username"],
    ["a/b", "full instagram.com URL"],
    ["https://www.instagram.com/", "does not name"],
    ["https://www.instagram.com/p/bad code!/", "Invalid post code"],
    ["user-name", "Invalid username"],
  ];
  for (const [input, needle] of bad) {
    it(`rejects ${JSON.stringify(input)}`, () => {
      expect(() => parseInput(input)).toThrowError(InputError);
      expect(() => parseInput(input)).toThrowError(needle);
    });
  }

  it("rejects malformed percent-encoding as InputError, never raw URIError", () => {
    expect(() => parseInput("https://www.instagram.com/%E0%A4%A/")).toThrowError(InputError);
    expect(() => parseInput("https://www.instagram.com/stories/%E0%A4%A/123/")).toThrowError(InputError);
  });

  it("rejects over-long usernames and codes at the boundary", () => {
    expect(parseInput("a".repeat(30))).toEqual({ kind: "profile", username: "a".repeat(30) });
    expect(() => parseInput("a".repeat(31))).toThrowError(InputError);
    expect(() => parseInput(`https://www.instagram.com/p/${"a".repeat(65)}/`)).toThrowError(InputError);
  });
});

describe("parseInput additional URL forms", () => {
  it("maps /reels/<code> and /tv/<code> to reels, decoding the code segment", () => {
    expect(parseInput("https://www.instagram.com/reels/AbC-1_2/")).toEqual({ kind: "reel", code: "AbC-1_2" });
    expect(parseInput("https://www.instagram.com/tv/AbC123/")).toEqual({ kind: "reel", code: "AbC123" });
    expect(parseInput("https://www.instagram.com/p/AbC%2D123/")).toEqual({ kind: "post", code: "AbC-123" });
  });

  it("rejects reserved names reached via URL and look-alike hosts", () => {
    expect(() => parseInput("https://www.instagram.com/explore/")).toThrowError(InputError);
    expect(() => parseInput("https://instagram.com.evil.com/nasa/")).toThrowError(InputError);
    expect(() => parseInput("https://evilinstagram.com/nasa/")).toThrowError(InputError);
  });
});
