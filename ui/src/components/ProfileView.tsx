import { useCallback, useEffect, useRef, useState } from "react";
import type { MediaSummary, ProfileDTO, TabName } from "../../../shared/types";
import { api, ApiError, LOGIN_DISABLED, mediaUrl } from "../api";
import { formatCount } from "../format";
import { CarouselIcon, CommentIcon, ExpandIcon, GridIcon, HeartIcon, LockIcon, ReelsIcon, TagIcon, VerifiedIcon, XIcon } from "./Icons";
import { MediaImage } from "./MediaImage";
import { useDialog } from "./useDialog";

export type StoryTarget =
  | { type: "story"; username: string; avatar: string }
  | { type: "highlight"; id: string; title: string; cover: string; username: string; avatar: string };

interface Props {
  username: string;
  tab: TabName;
  onTabChange: (tab: TabName) => void;
  notify: (message: string) => void;
  onOpenPost: (code: string, kind: "post" | "reel", avatar: string) => void;
  onOpenReels: (items: MediaSummary[], profile: ProfileDTO, startCode: string) => void;
  onStory: (target: StoryTarget) => void;
  suspended?: boolean;
}

const TABS: Array<{ name: TabName; label: string }> = [
  { name: "posts", label: "Posts" },
  { name: "reels", label: "Reels" },
  { name: "tagged", label: "Tagged" },
];

function TabIcon({ tab }: { tab: TabName }) {
  if (tab === "posts") return <GridIcon width={12} height={12} />;
  if (tab === "reels") return <ReelsIcon width={12} height={12} />;
  return <TagIcon width={12} height={12} />;
}

export function ProfileView({ username, tab, onTabChange, notify, onOpenPost, onOpenReels, onStory, suspended = false }: Props) {
  const [profile, setProfile] = useState<ProfileDTO | null>(null);
  const [items, setItems] = useState<MediaSummary[]>([]);
  const [endCursor, setEndCursor] = useState<string | null>(null);
  const [hasNext, setHasNext] = useState(false);
  const [partial, setPartial] = useState(false);
  const [source, setSource] = useState<string>("");
  const [stale, setStale] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreFailed, setLoadMoreFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentinelEl, setSentinelEl] = useState<HTMLDivElement | null>(null);
  const reqSeq = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const picRef = useRef<HTMLDivElement | null>(null);
  const [showPic, setShowPic] = useState(false);
  useDialog(picRef, () => setShowPic(false), showPic);
  useEffect(() => {
    if (showPic) document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = "";
    };
  }, [showPic]);

  const loadTab = useCallback(
    async (nextTab: TabName) => {
      const seq = ++reqSeq.current;
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;
      setLoading(true);
      setError(null);
      setLoadMoreFailed(false);
      try {
        const res = await api.profile(username, nextTab, null, controller.signal);
        if (seq !== reqSeq.current) return;
        setProfile(res.profile);
        setItems(res.page.items);
        setEndCursor(res.page.endCursor);
        setHasNext(res.page.hasNextPage);
        setPartial(res.page.partial);
        setSource(res.source);
        setStale(res.stale);
      } catch (err) {
        if (seq !== reqSeq.current) return;
        if (err instanceof ApiError && err.code === "aborted") return;
        setError(err instanceof ApiError ? err.message : "Could not load this profile.");
        // Keep any already-loaded profile/header intact; only a first-load failure blanks the view.
        setProfile((prev) => prev);
      } finally {
        if (seq === reqSeq.current) setLoading(false);
      }
    },
    [username],
  );

  useEffect(() => {
    void loadTab(tab);
    return () => {
      reqSeq.current += 1;
      controllerRef.current?.abort();
    };
  }, [username, tab, loadTab]);

  const loadMore = useCallback(async () => {
    if (suspended || endCursor === null || !hasNext || loadingMore || loading) return;
    const seq = reqSeq.current;
    const cursorAtCall = endCursor;
    setLoadingMore(true);
    setLoadMoreFailed(false);
    try {
      const res = await api.profile(username, tab, endCursor);
      if (seq !== reqSeq.current) return;
      const fresh = res.page.items.filter((item) => !items.some((prev) => prev.code === item.code));
      // A page of pure duplicates with an unchanged cursor would loop forever; stop paging.
      if (fresh.length === 0 && res.page.items.length > 0 && res.page.endCursor === cursorAtCall) {
        setHasNext(false);
        return;
      }
      setItems((prev) => {
        const seen = new Set(prev.map((p) => p.code));
        return [...prev, ...res.page.items.filter((i) => !seen.has(i.code))];
      });
      setEndCursor(res.page.endCursor);
      setHasNext(res.page.hasNextPage);
      setPartial(res.page.partial);
    } catch {
      if (seq !== reqSeq.current) return;
      // Keep hasNext so the user can retry; never dead-end pagination on a transient failure.
      setLoadMoreFailed(true);
      setPartial(true);
    } finally {
      if (seq === reqSeq.current) setLoadingMore(false);
    }
  }, [suspended, endCursor, hasNext, loadingMore, loading, username, tab, items]);

  useEffect(() => {
    if (sentinelEl === null) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void loadMore();
      },
      { rootMargin: "600px" },
    );
    observer.observe(sentinelEl);
    return () => observer.disconnect();
  }, [sentinelEl, loadMore]);

  if (loading && profile === null) {
    return (
      <div aria-busy="true">
        <div className="profile-head">
          <div className="skeleton-tile" style={{ width: 150, height: 150, borderRadius: "50%" }} />
          <div style={{ flex: 1 }}>
            <div className="skeleton-tile" style={{ height: 22, width: 180, marginBottom: 16 }} />
            <div className="skeleton-tile" style={{ height: 16, width: 320, marginBottom: 10 }} />
            <div className="skeleton-tile" style={{ height: 16, width: 240 }} />
          </div>
        </div>
        <div className="grid" style={{ marginTop: 30 }}>
          {Array.from({ length: 12 }, (_, i) => (
            <div key={i} className="skeleton-tile" />
          ))}
        </div>
      </div>
    );
  }

  if (error !== null && profile === null) {
    return (
      <div className="state-box" role="alert">
        <LockIcon width={40} height={40} />
        <h2>Profile unavailable</h2>
        <p>{error}</p>
        <button
          type="button"
          className="btn-secondary"
          onClick={() => {
            setError(null);
            setLoading(true);
            void loadTab(tab);
          }}
        >
          Try again
        </button>
      </div>
    );
  }

  if (profile === null) {
    return (
      <div className="state-box" role="alert">
        <h2>Profile unavailable</h2>
        <p>This profile could not be loaded.</p>
      </div>
    );
  }

  const disabledAction = (): void => notify(LOGIN_DISABLED);
  const hasStoryAccess = profile.hasStory && !profile.isPrivate;

  return (
    <div>
      <section className="profile-head">
        <div className="avatar-wrap">
          <button
            type="button"
            className={`avatar-ring${hasStoryAccess ? " has-story" : " no-story"}`}
            onClick={() => {
              if (hasStoryAccess) {
                onStory({ type: "story", username: profile.username, avatar: profile.profilePicUrl });
              } else {
                setShowPic(true);
              }
            }}
            aria-label={
              hasStoryAccess ? `View ${profile.username} story` : `View ${profile.username} profile picture enlarged`
            }
            title={hasStoryAccess ? "View story" : "View profile picture"}
          >
            <MediaImage src={mediaUrl(profile.profilePicUrl)} alt={`${profile.username} profile`} />
          </button>
          <button
            type="button"
            className="avatar-expand avatar-zoom"
            onClick={() => setShowPic(true)}
            aria-label={`View ${profile.username} profile picture enlarged`}
            title="View profile picture enlarged"
          >
            <ExpandIcon width={15} height={15} />
          </button>
        </div>
        <div className="profile-meta">
          <div className="profile-title-row">
            <h1 className="profile-username">
              {profile.username}
              {profile.isVerified && (
                <>
                  <VerifiedIcon width={16} height={16} />
                  <span className="sr-only">(verified)</span>
                </>
              )}
            </h1>
            <div className="profile-actions">
              <button type="button" className="btn-primary" style={{ height: 32 }} onClick={disabledAction}>
                Follow
              </button>
              <button type="button" className="btn-secondary" style={{ height: 32 }} onClick={disabledAction}>
                Message
              </button>
            </div>
          </div>
          <ul className="counts">
            {(
              [
                ["posts", profile.mediaCount],
                ["followers", profile.followers],
                ["following", profile.following],
              ] as const
            ).map(([label, value]) => (
              <li key={label}>
                <span>
                  <strong>{formatCount(value)}</strong> {label}
                </span>
              </li>
            ))}
          </ul>
          <div className="bio-wrap">
            {profile.fullName.length > 0 && (
              <p className="bio">
                <span className="name">{profile.fullName}</span>
              </p>
            )}
            {profile.biography.length > 0 && <p className="bio">{profile.biography}</p>}
          </div>
        </div>
      </section>

      {profile.isPrivate ? (
        <div className="private-note">
          <LockIcon width={30} height={30} />
          <div>
            <strong>This profile is private</strong>
            <span>Only approved followers can see these posts. The anonymous viewer cannot open private content.</span>
          </div>
        </div>
      ) : (
        <>
          {profile.highlights.length > 0 && (
            <section className="highlights" aria-label="Highlights">
              {profile.highlights.map((h) => (
                <button
                  key={h.id}
                  type="button"
                  className="highlight-item"
                  onClick={() =>
                    onStory({
                      type: "highlight",
                      id: h.id,
                      title: h.title,
                      cover: h.coverUrl,
                      username: profile.username,
                      avatar: profile.profilePicUrl,
                    })
                  }
                >
                  <MediaImage src={mediaUrl(h.coverUrl)} alt={h.title} />
                  <span>{h.title}</span>
                </button>
              ))}
            </section>
          )}

          <nav className="tabs" aria-label="Profile tabs" role="tablist">
            {TABS.map((t) => (
              <button
                key={t.name}
                type="button"
                role="tab"
                aria-selected={tab === t.name}
                className={`tab${tab === t.name ? " active" : ""}`}
                onClick={() => {
                  if (tab !== t.name) onTabChange(t.name);
                }}
              >
                <TabIcon tab={t.name} />
                {t.label}
              </button>
            ))}
          </nav>

          {loading ? (
            <div className="grid" style={{ marginTop: 4 }} aria-busy="true">
              {Array.from({ length: 12 }, (_, i) => (
                <div key={i} className="skeleton-tile" />
              ))}
            </div>
          ) : error !== null ? (
            <div className="state-box" role="alert">
              <h2>Could not load {tab}</h2>
              <p>{error}</p>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => {
                  setError(null);
                  setLoading(true);
                  void loadTab(tab);
                }}
              >
                Try again
              </button>
            </div>
          ) : items.length === 0 ? (
            <div className="state-box">
              <h2>No {tab} to show</h2>
              <p>
                {tab === "tagged"
                  ? "Tagged posts need login in the anonymous viewer."
                  : partial
                    ? "Instagram did not return this tab for logged-out viewing right now."
                    : "This profile has no media in this tab yet."}
              </p>
            </div>
          ) : (
            <div className="grid">
              {items.map((item) => (
                <button
                  key={item.code}
                  type="button"
                  className="tile"
                  onClick={() => {
                    if (item.kind === "reel") {
                      onOpenReels(tab === "reels" ? items : items.filter((i) => i.kind === "reel" || i.kind === "video"), profile, item.code);
                    } else {
                      onOpenPost(item.code, "post", profile.profilePicUrl);
                    }
                  }}
                  aria-label={`Open ${item.kind} ${item.code}`}
                >
                  <MediaImage src={mediaUrl(item.thumbnailUrl)} alt="" loading="lazy" />
                  {(item.kind === "reel" || item.kind === "video" || item.kind === "carousel") && (
                    <span className="tile-badge">
                      {item.kind === "carousel" ? <CarouselIcon width={20} height={20} /> : <ReelsIcon width={20} height={20} />}
                    </span>
                  )}
                  <span className="tile-hover">
                    <span className="stat">
                      <HeartIcon width={20} height={20} fill="#fff" stroke="#fff" /> {formatCount(item.likeCount)}
                    </span>
                    <span className="stat">
                      <CommentIcon width={20} height={20} fill="#fff" stroke="#fff" /> {formatCount(item.commentCount)}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          )}
          {hasNext && <div ref={setSentinelEl} />}
          {loadingMore && <p className="grid-note">Loading more…</p>}
          {loadMoreFailed && !loadingMore && (
            <p className="grid-note">
              Could not load more right now.{" "}
              <button type="button" className="btn-secondary" onClick={() => void loadMore()}>
                Try again
              </button>
            </p>
          )}
          {partial && !loadingMore && !loadMoreFailed && !loading && items.length > 0 && (
            <p className="grid-note">More {tab} are unavailable for logged-out viewing right now. Showing what Instagram returned.</p>
          )}
        </>
      )}
      <p className="source-line">
        {source === "cache" ? (stale ? "Served from local cache (stale)" : "Served from local cache") : source === "fixture" ? "Offline fixture data" : "Fetched logged-out just now"}
      </p>
      {showPic && (
        <div
          className="overlay pic-overlay"
          role="dialog"
          aria-modal="true"
          aria-label={`${profile.username} profile picture`}
          ref={picRef}
          onClick={() => setShowPic(false)}
        >
          <button type="button" className="overlay-close" onClick={() => setShowPic(false)} aria-label="Close profile picture">
            <XIcon />
          </button>
          <figure className="pic-viewer" onClick={(e) => e.stopPropagation()}>
            <MediaImage src={mediaUrl(profile.profilePicUrl)} alt={`${profile.username} profile picture enlarged`} />
            <figcaption>
              <span>@{profile.username}</span>
              {hasStoryAccess && (
                <button
                  type="button"
                  className="btn-primary"
                  onClick={() => {
                    setShowPic(false);
                    onStory({ type: "story", username: profile.username, avatar: profile.profilePicUrl });
                  }}
                >
                  View story
                </button>
              )}
            </figcaption>
          </figure>
        </div>
      )}
    </div>
  );
}
