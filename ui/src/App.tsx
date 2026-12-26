import { useCallback, useEffect, useRef, useState } from "react";
import { InputError, MAX_INPUT_LENGTH, parseInput } from "../../shared/input";
import { hosted } from "./connection";
import { ConnectionHelp } from "./components/Feedback";
import { HistoryIcon, HomeIcon, ReelsIcon, SearchIcon, UserIcon } from "./components/Icons";
import { PostModal } from "./components/PostModal";
import { ProfileView } from "./components/ProfileView";
import { pathFor, profileRoute, readRoute, type Route } from "./routes";
import { useRecent } from "./useRecent";

const base = import.meta.env.BASE_URL;
const current = () => readRoute(window.location, base);
const isViewer = (route: Route) => route.name === "post" || (route.name === "profile" && route.viewer !== null);

export function App() {
  const [route, setRoute] = useState<Route>(current);
  const [searchOpen, setSearchOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [validation, setValidation] = useState("");
  const [lastProfile, setLastProfile] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [focus, setFocus] = useState<"search" | "recent" | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const recent = useRef<HTMLElement>(null);
  const closing = useRef(false);
  const { history, busy, error, visit, change } = useRecent();

  const recordVisit = useCallback((username: string) => {
    setLastProfile(username);
    visit(username);
  }, [visit]);

  useEffect(() => {
    const read = () => {
      closing.current = false;
      setValidation("");
      setRoute(current());
      setSearchOpen(false);
    };
    window.addEventListener("popstate", read);
    window.addEventListener("hashchange", read);
    return () => {
      window.removeEventListener("popstate", read);
      window.removeEventListener("hashchange", read);
    };
  }, []);

  useEffect(() => {
    const title = route.name === "profile" ? "@" + route.username : route.name === "post" ? "Post"
      : route.name === "invalid" ? "Invalid link" : route.name === "recent" ? "Recently viewed" : "Public profile viewer";
    document.title = `${title} · AnonyView`;
  }, [route]);

  useEffect(() => {
    if (focus === "search" && input.current) {
      input.current.focus();
      input.current.select();
      setFocus(null);
    }
    if (focus === "recent" && !busy && recent.current) {
      recent.current.focus({ preventScroll: true });
      recent.current.scrollIntoView({ block: "nearest" });
      setFocus(null);
    }
  }, [busy, focus, route]);

  function navigate(next: Route, replace = false) {
    const hash = "#" + pathFor(next);
    const target = base + hash;
    const opened = isViewer(next) && (!replace || window.history.state?.opened === true);
    if (replace) window.history.replaceState({ opened }, "", target);
    else if (hash !== window.location.hash) window.history.pushState({ opened }, "", target);
    setRoute(next);
    setSearchOpen(false);
    setValidation("");
    setFocus(null);
    if (!isViewer(next) && !isViewer(route) &&
      !(route.name === "profile" && next.name === "profile" && route.username === next.username)) {
      window.scrollTo({ top: 0 });
    }
  }

  const closeViewer = useCallback(() => {
    if (closing.current) return;
    if (window.history.state?.opened === true && window.history.length > 1) {
      closing.current = true;
      window.history.back();
    } else {
      const back = route.name === "profile" ? profileRoute(route.username, route.tab) : { name: "home" } as const;
      window.history.replaceState(null, "", base + "#" + pathFor(back));
      setRoute(back);
    }
  }, [route]);

  function submitSearch() {
    try {
      const parsed = parseInput(search);
      setSearch("");
      setSearchOpen(false);
      if (parsed.kind === "profile") {
        if (route.name === "profile" && route.username === parsed.username) {
          setValidation("");
          setRefresh((n) => n + 1);
        } else {
          navigate(profileRoute(parsed.username));
        }
      } else navigate({ name: "post", code: parsed.code, kind: parsed.kind });
    } catch (cause) {
      if (search.includes("/") || search.length > 30) setSearch("");
      setValidation(cause instanceof InputError ? cause.message : "Enter a username or an Instagram link.");
      input.current?.focus();
    }
  }

  const showHome = route.name === "home" || route.name === "recent";
  function focusSearch() {
    if (!showHome) setSearchOpen(true);
    setFocus("search");
  }
  function shortcut(tab: "posts" | "reels") {
    const username = (route.name === "profile" && lastProfile === route.username) ? lastProfile : history?.usernames[0];
    if (username) navigate(profileRoute(username, tab));
    else {
      focusSearch();
      setValidation("Open a profile first to use this shortcut.");
    }
  }
  const navItems = [
    { label: "Home", Icon: HomeIcon, active: route.name === "home", onClick: () => navigate({ name: "home" }) },
    { label: "Search", Icon: SearchIcon, active: false, onClick: focusSearch },
    { label: "Reels", Icon: ReelsIcon, active: route.name === "profile" && route.tab === "reels", onClick: () => shortcut("reels") },
    { label: "Recently viewed", Icon: HistoryIcon, active: route.name === "recent", onClick: () => {
      navigate({ name: "recent" });
      setFocus("recent");
    } },
    { label: "Profile", Icon: UserIcon, active: route.name === "profile" && route.tab !== "reels", onClick: () => shortcut("posts") },
  ];
  const searchForm = (
    <>
              <form className="searchbox" role="search" onKeyDown={(event) => { if (event.key === "Escape" && !showHome) setSearchOpen(false); }} onSubmit={(event) => { event.preventDefault(); submitSearch(); }}>
                <label className="sr-only" htmlFor="home-search">Instagram username or URL</label>
                <input id="home-search" ref={input} className="search-input" value={search}
                  onChange={(event) => { setSearch(event.target.value); setValidation(""); }}
                  maxLength={MAX_INPUT_LENGTH + 1} aria-invalid={!!validation} aria-describedby={validation ? "input-error" : undefined}
                  placeholder="@username or Instagram link" autoComplete="off" autoCapitalize="none" spellCheck={false} />
                <button type="submit" className="btn-primary">View</button>
              </form>
              {validation && <p id="input-error" role="alert">{validation}</p>}
    </>
  );
  const logo = (
    <button type="button" className="wordmark" onClick={() => navigate({ name: "home" })} aria-label="AnonyView home">
      <svg width="28" height="28" viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth="2.3" strokeLinecap="round" aria-hidden="true">
        <path d="M3 9V6q0-3 3-3h3m10 0h3q3 0 3 3v3m0 10v3q0 3-3 3h-3M9 25H6q-3 0-3-3v-3" />
        <circle cx="14" cy="14" r="5.5" />
      </svg>
      anonyview
    </button>
  );

  return (
    <div className="shell">
      <aside className="rail">
        {logo}
        <nav className="rail-nav" aria-label="Primary">
          {navItems.map(({ label, Icon, active, onClick }) => (
            <button key={label} type="button" className={`rail-item${active ? " active" : ""}`}
              onClick={onClick} aria-current={active ? "page" : undefined}>
              <Icon /> {label}
            </button>
          ))}
        </nav>
        <p className="rail-foot">Public profiles only. AnonyView never asks for your Instagram login.</p>
      </aside>
      <header className="topbar">
        {logo}
        {!showHome && <button type="button" onClick={focusSearch} aria-label="Search"><SearchIcon /></button>}
      </header>
      <main className="main">
        <div className="main-inner">
          {!showHome && searchOpen && <div className="compact-search">{searchForm}</div>}
          {showHome && (
            <div className="home">
              <h1>View a public profile</h1>
              <p>Enter an Instagram username or paste a profile, post or reel link.</p>
              {searchForm}
              <section ref={recent} tabIndex={-1} className="recent" id="recent-section" aria-label="Recently viewed" aria-busy={busy}>
                <div className="recent-heading">
                  <h2>Recently viewed</h2>
                  {!!history?.usernames.length && <button type="button" disabled={busy}
                    onClick={() => change({ type: "clear" })}>Clear history</button>}
                </div>
                {error ? (
                  <>
                    {hosted && error.code === "network" ? <ConnectionHelp /> : <p role="alert">Couldn’t update recent profiles. {error.message}</p>}
                    <button disabled={busy} className="btn-secondary" type="button" onClick={() => change({ type: "load" })}>Reconnect</button>
                  </>
                ) : !history ? <p>Loading history…</p>
                  : history.usernames.length === 0 ? <p>{history.enabled ? "No profiles viewed yet." : "History is off."}</p>
                  : <div className="recent-list">
                    {history.usernames.map((username) => (
                      <button key={username} type="button" className="chip" onClick={() => navigate(profileRoute(username))}>
                        <bdi>@{username}</bdi>
                      </button>
                    ))}
                  </div>}
                {history && (
                  <label className="history-setting">
                    <input type="checkbox" checked={history.enabled} disabled={busy}
                      onChange={(event) => change({ type: "enable", enabled: event.target.checked })} />
                    Save recent profiles on this device
                  </label>
                )}
              </section>
              <details className="privacy">
                <summary>How private is this viewer?</summary>
                <p>Only public content is available. {hosted
                    ? "Searches go to the public AnonyView server on Railway. It holds public results in memory for up to five minutes. This browser saves up to eight recent profiles for 24 hours. Anyone using the same browser profile can see them."
                    : "Instagram can see requests from your network. Your local server caches public data and can save recent profiles."}
                  {" "}Clearing this list leaves the server cache and your browser history intact.</p>
              </details>
            </div>
          )}
          {route.name === "invalid" && (
            <div className="state-box" role="alert">
              <h2>Invalid link</h2>
              <p>Check the profile, tab or post link and try again.</p>
              <button type="button" className="btn-secondary" onClick={focusSearch}>Go to search</button>
            </div>
          )}
          {route.name === "profile" && (
            <ProfileView key={route.username} username={route.username} tab={route.tab} viewer={route.viewer} refresh={refresh}
              onTabChange={(tab) => navigate(profileRoute(route.username, tab))}
              onVisit={recordVisit} onClose={closeViewer}
              onOpen={(viewer) => navigate(profileRoute(route.username, route.tab, viewer), route.viewer !== null)} />
          )}
        </div>
      </main>
      <nav className="bottomnav" aria-label="Primary mobile">
        {navItems.map(({ label, Icon, active, onClick }) => (
          <button key={label} type="button" className={active ? "active" : ""} onClick={onClick}
            aria-label={label} aria-current={active ? "page" : undefined}>
            <Icon />
          </button>
        ))}
      </nav>
      {route.name === "post" && (
        <PostModal key={route.kind + route.code} code={route.code} kind={route.kind} profile={null} onClose={closeViewer} />
      )}
    </div>
  );
}
