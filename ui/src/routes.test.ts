import { describe, expect, it } from "vitest";
import { pathFor, readRoute, routeFromPath } from "./routes";

describe("shareable routes", () => {
  it.each(["/", "/recent", "/p/A_b-1", "/reel/a", "/u/a", "/u/a/reels", "/u/a/tagged", "/u/a/posts/p/Q", "/u/b/reels/reel/R",
    "/u/a/posts/picture", "/u/a/posts/story", "/u/a/posts/highlight/12345678910111213"])("round-trips %s under a Pages subpath", (path) => {
    const route = readRoute({ pathname: "/AnonyView/", hash: "#" + path }, "/AnonyView/");
    expect(route.name).not.toBe("invalid");
    expect(pathFor(route)).toBe(path);
  });
  it.each(["/u/alice/reel", "/u/a//", "/u/b/garbage", "/reel/a/b", "/u/a/tagged/story", "/u/b/posts/highlight/x",
    "/u/%zz", "/p/%2f", "/u/a/posts/picture/oops", "/p/abc%252Fxyz"])("rejects %s", (path) => {
    expect(routeFromPath(path).name).toBe("invalid");
  });
  it("preserves clean local paths", () => {
    expect(readRoute({ pathname: "/u/Alice/reels/", hash: "" }, "/")).toMatchObject({ username: "alice", tab: "reels" });
  });
});
