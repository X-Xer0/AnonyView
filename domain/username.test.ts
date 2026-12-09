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
});
