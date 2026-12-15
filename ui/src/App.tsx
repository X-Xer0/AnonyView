import { useCallback, useEffect, useRef, useState } from "react";
import type { MediaSummary, ProfileDTO, TabName } from "../../shared/types";
import { assertValidUsername, InputError, parseCode, parseInput, safeDecodeSegment } from "../../shared/input";
import { api } from "./api";
import { HistoryIcon, HomeIcon, ReelsIcon, SearchIcon, UserIcon } from "./components/Icons";
import { PostModal } from "./components/PostModal";
import { ProfileView, type StoryTarget } from "./components/ProfileView";
import { ReelView } from "./components/ReelView";
import { StoryViewer } from "./components/StoryViewer";

type Route =
  | { name: "home" }
  | { name: "profile"; username: string; tab: TabName }
  | { name: "post"; code: string; kind: "post" | "reel" }
  | { name: "invalid" };

function routeFromPath(pathname: string): Route {
  const parts = pathname.split("/").filter((s) => s.length > 0);
  const first = parts[0] ?? "";
  try {
    if (first === "u" && parts[1] !== undefined) {
      const tab: TabName = parts[2] === "reels" ? "reels" : parts[2] === "tagged" ? "tagged" : "posts";
      return { name: "profile", username: assertValidUsername(safeDecodeSegment(parts[1])), tab };
    }
    if ((first === "p" || first === "reel" || first === "reels") && parts[1] !== undefined) {
      return { name: "post", code: parseCode(safeDecodeSegment(parts[1]), "post"), kind: first === "p" ? "post" : "reel" };
    }
  } catch (err) {
    if (err instanceof InputError) return { name: "invalid" };
    return { name: "invalid" };
  }
  if (pathname === "/" || pathname === "") return { name: "home" };
  return first.length === 0 ? { name: "home" } : { name: "invalid" };
}

function pathFor(route: Route): string {
  if (route.name === "profile") {
    const user = encodeURIComponent(route.username);
    return route.tab === "posts" ? `/u/${user}` : `/u/${user}/${route.tab}`;
  }
  if (route.name === "post") {
    return route.kind === "reel" ? `/reel/${encodeURIComponent(route.code)}` : `/p/${encodeURIComponent(route.code)}`;
  }
  return "/";
}

interface PostOrigin {
  username: string;
  tab: TabName;
  avatar: string;
}

export function App() {
  const [route, setRoute] = useState<Route>(() => routeFromPath(window.location.pathname));
  const [search, setSearch] = useState("");
  const [recent, setRecent] = useState<string[]>([]);
  const [toast, setToast] = useState<{ id: number; message: string } | null>(null);
  const [lastUsername, setLastUsername] = useState<string | null>(null);
  const [postOrigin, setPostOrigin] = useState<PostOrigin | null>(null);
  const [reelsState, setReelsState] = useState<{ items: MediaSummary[]; profile: ProfileDTO; startCode: string } | null>(null);
  const [storyTarget, setStoryTarget] = useState<StoryTarget | null>(null);
  const searchRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const toastSeq = useRef(0);

  const notify = useCallback((message: string) => {
    toastSeq.current += 1;
    setToast({ id: toastSeq.current, message });
  }, []);

  const navigate = useCallback((next: Route, opts?: { preserveScroll?: boolean }) => {
    const target = pathFor(next);
    if (target !== window.location.pathname) {
      window.history.pushState({ aview: true }, "", target);
    }
    setRoute(next);
    if (opts?.preserveScroll !== true) window.scrollTo({ top: 0 });
  }, []);

  useEffect(() => {
    const onPop = (): void => setRoute(routeFromPath(window.location.pathname));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // Transient overlays never outlive the route that spawned them.
  useEffect(() => {
    setReelsState(null);
    setStoryTarget(null);
  }, [route]);

  useEffect(() => {
    const controller = new AbortController();
    api
      .recent(controller.signal)
      .then(setRecent)
      .catch(() => undefined);
    return () => controller.abort();
  }, [route]);

  useEffect(() => {
    if (route.name === "profile") setLastUsername(route.username);
  }, [route]);

  useEffect(() => {
    if (route.name === "profile") document.title = `@${route.username} · AnonyView`;
    else if (route.name === "post") document.title = `${route.code} · AnonyView`;
    else if (route.name === "invalid") document.title = "Bad link · AnonyView";
    else document.title = "AnonyView — anonymous Instagram viewer";
  }, [route]);

  const overlayOpen = route.name === "post" || reelsState !== null || storyTarget !== null;
  useEffect(() => {
    document.body.style.overflow = overlayOpen ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [overlayOpen]);

  const submitSearch = (raw: string): void => {
    let parsed: ReturnType<typeof parseInput>;
    try {
      parsed = parseInput(raw);
    } catch (err) {
      notify(err instanceof InputError ? err.message : "Could not parse that input.");
      return;
    }
    if (parsed.kind === "profile") {
      setPostOrigin(null);
      navigate({ name: "profile", username: parsed.username, tab: "posts" });
    } else {
      setPostOrigin(null);
      navigate({ name: "post", code: parsed.code, kind: parsed.kind });
    }
  };

  const openReelsTab = (): void => {
    const username = route.name === "profile" ? route.username : lastUsername;
    if (username === null) {
      notify("Open a profile first, then Reels shows its reels tab.");
      return;
    }
    navigate({ name: "profile", username, tab: "reels" });
  };

  const openLastProfile = (): void => {
    const username = route.name === "profile" ? route.username : (recent[0] ?? lastUsername);
    if (username === null || username === undefined) {
      notify("No profile viewed yet. Search for one first.");
      return;
    }
    navigate({ name: "profile", username, tab: "posts" });
  };

  const goRecent = (): void => {
    if (route.name !== "home") navigate({ name: "home" });
    window.requestAnimationFrame(() => {
      document.getElementById("recent-section")?.scrollIntoView({ block: "start" });
    });
  };

  const focusSearch = (): void => {
    for (const id of ["rail-search", "top-search", "home-search"]) {
      const el = searchRefs.current[id];
      if (el !== undefined && el !== null && el.offsetParent !== null) {
        el.focus();
        el.select();
        return;
      }
    }
  };

  const closePost = (): void => {
    const state: unknown = window.history.state;
    if (isRecord(state) && state["aview"] === true && window.history.length > 1) {
      window.history.back();
    } else if (postOrigin !== null) {
      navigate({ name: "profile", username: postOrigin.username, tab: postOrigin.tab });
    } else {
      navigate({ name: "home" });
    }
  };

  const searchForm = (id: string) => (
    <form
      className="searchbox"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        submitSearch(search);
      }}
    >
      <label className="sr-only" htmlFor={id}>
        Instagram username or URL
      </label>
      <input
        id={id}
        ref={(el) => {
          searchRefs.current[id] = el;
        }}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="@username or profile URL"
        autoComplete="off"
        spellCheck={false}
      />
      <button type="submit" className="btn-primary">
        View
      </button>
    </form>
  );

  const profileUsername =
    route.name === "profile" ? route.username : route.name === "post" ? (postOrigin?.username ?? null) : null;
  const underlyingTab: TabName = route.name === "profile" ? route.tab : (postOrigin?.tab ?? "posts");
  const navItems = [
    { label: "Home", Icon: HomeIcon, active: route.name === "home", onClick: () => navigate({ name: "home" }) },
    { label: "Search", Icon: SearchIcon, active: false, onClick: focusSearch },
    { label: "Reels", Icon: ReelsIcon, active: route.name === "profile" && route.tab === "reels", onClick: openReelsTab },
    { label: "Recently viewed", Icon: HistoryIcon, active: false, onClick: goRecent },
    {
      label: "Profile",
      Icon: UserIcon,
      active: route.name === "profile" || route.name === "post",
      onClick: openLastProfile,
    },
  ];

  return (
    <div className="shell">
      <aside className="rail">
        <button type="button" className="wordmark" onClick={() => navigate({ name: "home" })}>
          anonyview
        </button>
        <div className="rail-search">{searchForm("rail-search")}</div>
        <nav className="rail-nav" aria-label="Primary">
          {navItems.map(({ label, Icon, active, onClick }) => (
            <button
              key={label}
              type="button"
              className={`rail-item${active ? " active" : ""}`}
              onClick={onClick}
              aria-current={active ? "page" : undefined}
            >
              <Icon /> {label}
            </button>
          ))}
        </nav>
        <p className="rail-foot">
          Anonymous viewer for public profiles on this machine only. No Instagram login is stored.
        </p>
      </aside>

      <header className="topbar">
        <button type="button" className="wordmark" onClick={() => navigate({ name: "home" })} aria-label="AnonyView home">
          anonyview
        </button>
        {searchForm("top-search")}
      </header>

      <main className="main">
        <div className="main-inner">
          {route.name === "home" && (
            <div className="home">
              <h1>View a public profile</h1>
              <p>Enter a username or a full Instagram URL. No login. Public profiles only.</p>
              {searchForm("home-search")}
              {recent.length > 0 && (
                <section className="recent" id="recent-section" aria-label="Recently viewed">
                  <h2>Recently viewed</h2>
                  <div className="recent-list">
                    {recent.map((u) => (
                      <button key={u} type="button" className="chip" onClick={() => navigate({ name: "profile", username: u, tab: "posts" })}>
                        @{u}
                      </button>
                    ))}
                  </div>
                </section>
              )}
            </div>
          )}
          {route.name === "invalid" && (
            <div className="state-box" role="alert">
              <h2>That link does not look right</h2>
              <p>The URL does not name a valid profile, post, or reel.</p>
              <button type="button" className="btn-secondary" onClick={() => navigate({ name: "home" })}>
                Go home
              </button>
            </div>
          )}
          {profileUsername !== null && (
            <ProfileView
              key={profileUsername}
              username={profileUsername}
              tab={underlyingTab}
              onTabChange={(nextTab) => {
                if (route.name === "profile") navigate({ name: "profile", username: route.username, tab: nextTab }, { preserveScroll: true });
              }}
              notify={notify}
              onOpenPost={(code, kind, avatar) => {
                setPostOrigin({ username: profileUsername, tab: underlyingTab, avatar });
                navigate({ name: "post", code, kind });
              }}
              onOpenReels={(items, profile, startCode) => setReelsState({ items, profile, startCode })}
              onStory={setStoryTarget}
              suspended={route.name === "post"}
            />
          )}
        </div>
      </main>

      <nav className="bottomnav" aria-label="Primary mobile">
        {navItems.map(({ label, Icon, active, onClick }) => (
          <button
            key={label}
            type="button"
            className={active ? "active" : ""}
            onClick={onClick}
            aria-label={label}
            aria-current={active ? "page" : undefined}
          >
            <Icon />
          </button>
        ))}
      </nav>

      {route.name === "post" && (
        <PostModal
          code={route.code}
          kind={route.kind}
          username={postOrigin?.username ?? ""}
          avatar={postOrigin?.avatar ?? ""}
          notify={notify}
          onClose={closePost}
        />
      )}
      {reelsState !== null && (
        <ReelView
          items={reelsState.items}
          startCode={reelsState.startCode}
          profile={reelsState.profile}
          notify={notify}
          onClose={() => setReelsState(null)}
        />
      )}
      {storyTarget !== null && <StoryViewer target={storyTarget} onClose={() => setStoryTarget(null)} />}
      {toast !== null && (
        <div key={toast.id} className="toast" role="status" onAnimationEnd={() => setToast(null)}>
          {toast.message}
        </div>
      )}
    </div>
  );
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
