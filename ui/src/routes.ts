import { assertValidUsername, MAX_INPUT_LENGTH, parseCode, parseHighlightId, parseTab, safeDecodeSegment } from "../../shared/input";
import type { TabName } from "../../shared/types";

export type Viewer =
  | { type: "picture" | "story" }
  | { type: "highlight"; id: string }
  | { type: "post" | "reel"; code: string };

export type Route =
  | { name: "home" | "recent" | "invalid" }
  | { name: "profile"; username: string; tab: TabName; viewer: Viewer | null }
  | { name: "post"; code: string; kind: "post" | "reel" };

export function profileRoute(username: string, tab: TabName = "posts", viewer: Viewer | null = null): Route {
  return { name: "profile", username, tab, viewer };
}

export function routeFromPath(path: string): Route {
  const invalid: Route = { name: "invalid" };
  if (path === "/" || path === "") return { name: "home" };
  if (!path.startsWith("/") || path.length > MAX_INPUT_LENGTH) return invalid;
  try {
    const parts = path.slice(1).replace(/\/$/, "").split("/").map(safeDecodeSegment);
    const [first, id, section, media, code] = parts;
    if (first === "recent" && parts.length === 1) return { name: "recent" };
    if (!id) return invalid;
    if ((first === "p" || first === "reel" || first === "reels") && parts.length === 2) {
      return { name: "post", kind: first === "p" ? "post" : "reel", code: parseCode(id) };
    }
    if (first !== "u") return invalid;
    const user = assertValidUsername(id);
    const tab = parseTab(section);
    if (parts.length <= 3) return profileRoute(user, tab);
    if (tab === "tagged") return invalid;
    if (parts.length === 4 && (media === "picture" || media === "story")) return profileRoute(user, tab, { type: media });
    if (parts.length !== 5 || !code) return invalid;
    if (media === "highlight") return profileRoute(user, tab, { type: media, id: parseHighlightId(code) });
    if (media === "p" || media === "reel") {
      return profileRoute(user, tab, { type: media === "p" ? "post" : "reel", code: parseCode(code) });
    }
  } catch {
    return invalid;
  }
  return invalid;
}

// A viewer’s origin lives in its own URL. Signed media never enters history state.
export function pathFor(route: Route): string {
  if (route.name === "recent") return "/recent";
  if (route.name === "post") return `/${route.kind === "post" ? "p" : "reel"}/${route.code}`;
  if (route.name !== "profile") return "/";
  const { username, viewer, tab } = route;
  const base = `/u/${username}`;
  if (!viewer) return tab === "posts" ? base : `${base}/${tab}`;
  const origin = `${base}/${tab}/`;
  if (viewer.type === "highlight") return origin + `highlight/${viewer.id}`;
  if (viewer.type === "post" || viewer.type === "reel") return origin + `${viewer.type === "post" ? "p" : "reel"}/${viewer.code}`;
  return origin + viewer.type;
}

export function readRoute({ pathname, hash }: Pick<Location, "pathname" | "hash">, base: string): Route {
  if (hash.length > 1) return routeFromPath(hash.slice(1));
  const relative = pathname.startsWith(base) ? "/" + pathname.slice(base.length) : pathname;
  return routeFromPath(relative);
}
