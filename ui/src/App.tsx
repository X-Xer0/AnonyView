import { useCallback, useEffect, useRef, useState } from "react";
import type { MediaSummary, ProfileDTO, TabName } from "../../shared/types";
import { api } from "./api";
import { HistoryIcon, HomeIcon, ReelsIcon, SearchIcon, UserIcon } from "./components/Icons";
import { PostModal } from "./components/PostModal";
import { ProfileView, type StoryTarget } from "./components/ProfileView";
import { ReelView } from "./components/ReelView";
import { StoryViewer } from "./components/StoryViewer";

type Route =
  | { name: "home" }
  | { name: "profile"; username: string; tab: TabName }
  | { name: "post"; code: string; kind: "post" | "reel" };

function routeFromPath(pathname: string): Route {
  const parts = pathname.split("/").filter((s) => s.length > 0);
  const first = parts[0] ?? "";
  if (first === "u" && parts[1] !== undefined) {
    const tab: TabName = parts[2] === "reels" ? "reels" : parts[2] === "tagged" ? "tagged" : "posts";
    return { name: "profile", username: decodeURIComponent(parts[1]), tab };
  }
  if ((first === "p" || first === "reel" || first === "reels") && parts[1] !== undefined) {
    return { name: "post", code: parts[1], kind: first === "p" ? "post" : "reel" };
  }
  return { name: "home" };
}

function pathFor(route: Route): string {
  if (route.name === "profile") {
    return route.tab === "posts" ? `/u/${route.username}` : `/u/${route.username}/${route.tab}`;
  }
  if (route.name === "post") return route.kind === "reel" ? `/reel/${route.code}` : `/p/${route.code}`;
  return "/";
}

export function App() {
  const [route, setRoute] = useState<Route>(() => routeFromPath(window.location.pathname));
  const [search, setSearch] = useState("");
  const [recent, setRecent] = useState<string[]>([]);
  const [toast, setToast] = useState<{ id: number; message: string } | null>(null);
  const [lastUsername, setLastUsername] = useState<string | null>(null);
  const [lastAvatar, setLastAvatar] = useState("");
  const [reelsState, setReelsState] = useState<{ items: MediaSummary[]; profile: ProfileDTO; startCode: string } | null>(null);
  const [storyTarget, setStoryTarget] = useState<StoryTarget | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  const notify = useCallback((message: string) => {
    setToast({ id: Date.now(), message });
  }, []);

  const navigate = useCallback((next: Route) => {
    const target = pathFor(next);
    if (target !== window.location.pathname) {
      window.history.pushState({}, "", target);
    }
    setRoute(next);
    window.scrollTo({ top: 0 });
  }, []);

  useEffect(() => {
    const onPop = (): void => setRoute(routeFromPath(window.location.pathname));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  useEffect(() => {
    api
      .recent()
      .then(setRecent)
      .catch(() => undefined);
  }, [route]);

  useEffect(() => {
    if (route.name === "profile") setLastUsername(route.username);
  }, [route]);

  const overlayOpen = route.name === "post" || reelsState !== null || storyTarget !== null;
  useEffect(() => {
    document.body.style.overflow = overlayOpen ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [overlayOpen]);

  const submitSearch = (raw: string): void => {
    const value = raw.trim();
    if (value.length === 0) {
      notify("Enter a username or an Instagram URL.");
      return;
    }
    const looksLikeUrl = /^https?:\/\//i.test(value) || value.toLowerCase().includes("instagram.com");
    if (looksLikeUrl) {
      const withScheme = /^https?:\/\//i.test(value) ? value : `https://${value}`;
      try {
        const url = new URL(withScheme);
        const parts = url.pathname.split("/").filter((s) => s.length > 0);
        const first = parts[0] ?? "";
        if ((first === "p" || first === "reel" || first === "reels") && parts[1] !== undefined) {
          navigate({ name: "post", code: parts[1], kind: first === "p" ? "post" : "reel" });
          return;
        }
        const userPart = first === "stories" ? (parts[1] ?? "") : first;
        if (userPart.length > 0) {
          navigate({ name: "profile", username: decodeURIComponent(userPart).toLowerCase(), tab: "posts" });
          return;
        }
      } catch {
        notify("Could not parse that URL.");
        return;
      }
      notify("That URL does not name a profile, post, or reel.");
      return;
    }
    const username = value.replace(/^@/, "").toLowerCase();
    navigate({ name: "profile", username, tab: "posts" });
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

  const focusSearch = (): void => {
    searchRef.current?.focus();
    searchRef.current?.select();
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
        ref={id === "rail-search" ? searchRef : undefined}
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

  const profileUsername = route.name === "profile" ? route.username : lastUsername;
  const postUsername = profileUsername ?? "";

  return (
    <div className="shell">
      <aside className="rail">
        <button type="button" className="wordmark" onClick={() => navigate({ name: "home" })}>
          anonyview
        </button>
        <div className="rail-search">{searchForm("rail-search")}</div>
        <nav className="rail-nav" aria-label="Primary">
          <button type="button" className={`rail-item${route.name === "home" ? " active" : ""}`} onClick={() => navigate({ name: "home" })}>
            <HomeIcon /> Home
          </button>
          <button type="button" className="rail-item" onClick={focusSearch}>
            <SearchIcon /> Search
          </button>
          <button type="button" className={`rail-item${route.name === "profile" && route.tab === "reels" ? " active" : ""}`} onClick={openReelsTab}>
            <ReelsIcon /> Reels
          </button>
          <button type="button" className="rail-item" onClick={() => navigate({ name: "home" })}>
            <HistoryIcon /> Recently viewed
          </button>
          <button type="button" className="rail-item" onClick={openLastProfile}>
            <UserIcon /> Profile
          </button>
        </nav>
        <p className="rail-foot">
          Anonymous viewer for public profiles on this machine only. No Instagram login is stored.
        </p>
      </aside>

      <header className="topbar">
        <button
          type="button"
          className="wordmark"
          onClick={() => navigate({ name: "home" })}
          aria-label="AnonyView home"
        >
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
                <section className="recent" aria-label="Recently viewed">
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
          {profileUsername !== null && route.name !== "home" && (
            <ProfileView
              username={profileUsername}
              initialTab={route.name === "profile" ? route.tab : "posts"}
              notify={notify}
              onOpenPost={(code, kind, avatar) => {
                setLastAvatar(avatar);
                navigate({ name: "post", code, kind });
              }}
              onOpenReels={(items, profile, startCode) => setReelsState({ items, profile, startCode })}
              onStory={setStoryTarget}
            />
          )}
        </div>
      </main>

      <nav className="bottomnav" aria-label="Primary mobile">
        <button type="button" className={route.name === "home" ? "active" : ""} onClick={() => navigate({ name: "home" })} aria-label="Home">
          <HomeIcon />
        </button>
        <button type="button" onClick={focusSearch} aria-label="Search">
          <SearchIcon />
        </button>
        <button type="button" className={route.name === "profile" && route.tab === "reels" ? "active" : ""} onClick={openReelsTab} aria-label="Reels">
          <ReelsIcon />
        </button>
        <button type="button" onClick={() => navigate({ name: "home" })} aria-label="Recently viewed">
          <HistoryIcon />
        </button>
        <button type="button" onClick={openLastProfile} aria-label="Profile">
          <UserIcon />
        </button>
      </nav>

      {route.name === "post" && (
        <PostModal
          code={route.code}
          kind={route.kind}
          username={postUsername}
          avatar={lastAvatar}
          notify={notify}
          onClose={() => window.history.back()}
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
