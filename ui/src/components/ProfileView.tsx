import { useCallback, useEffect, useRef, useState } from "react";
import type { MediaSummary, ProfileDTO, TabName } from "../../../shared/types";
import { api, ApiError, mediaUrl } from "../api";
import { formatCount } from "../format";
import { CarouselIcon, CommentIcon, ExpandIcon, GridIcon, HeartIcon, LockIcon, ReelsIcon, TagIcon, VerifiedIcon, XIcon } from "./Icons";

export type StoryTarget =
  | { type: "story"; username: string; avatar: string }
  | { type: "highlight"; id: string; title: string; cover: string; username: string; avatar: string };

interface Props {
  username: string;
  initialTab: TabName;
  notify: (message: string) => void;
  onOpenPost: (code: string, kind: "post" | "reel", avatar: string) => void;
  onOpenReels: (items: MediaSummary[], profile: ProfileDTO, startCode: string) => void;
  onStory: (target: StoryTarget) => void;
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

export function ProfileView({ username, initialTab, notify, onOpenPost, onOpenReels, onStory }: Props) {
  const [profile, setProfile] = useState<ProfileDTO | null>(null);
  const [tab, setTab] = useState<TabName>(initialTab);
  const [items, setItems] = useState<MediaSummary[]>([]);
  const [endCursor, setEndCursor] = useState<string | null>(null);
  const [hasNext, setHasNext] = useState(false);
  const [partial, setPartial] = useState(false);
  const [source, setSource] = useState<string>("");
  const [stale, setStale] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const reqSeq = useRef(0);
  const [showPic, setShowPic] = useState(false);

  const loadTab = useCallback(
    async (nextTab: TabName) => {
      const seq = ++reqSeq.current;
      setLoading(true);
      setError(null);
      try {
        const res = await api.profile(username, nextTab, null);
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
        setError(err instanceof ApiError ? err.message : "Could not load this profile.");
        setProfile(null);
      } finally {
        if (seq === reqSeq.current) setLoading(false);
      }
    },
    [username],
  );

  useEffect(() => {
    setTab(initialTab);
    void loadTab(initialTab);
  }, [username, initialTab, loadTab]);

  const loadMore = useCallback(async () => {
    if (endCursor === null || !hasNext || loadingMore || loading) return;
    setLoadingMore(true);
    try {
      const res = await api.profile(username, tab, endCursor);
      setItems((prev) => [...prev, ...res.page.items]);
      setEndCursor(res.page.endCursor);
      setHasNext(res.page.hasNextPage);
      setPartial(res.page.partial);
    } catch {
      setPartial(true);
      setHasNext(false);
    } finally {
      setLoadingMore(false);
    }
  }, [endCursor, hasNext, loadingMore, loading, username, tab]);

  useEffect(() => {
    const el = sentinelRef.current;
    if (el === null) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) void loadMore();
      },
      { rootMargin: "600px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [loadMore]);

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

  if (error !== null || profile === null) {
    return (
      <div className="state-box" role="alert">
        <LockIcon width={40} height={40} />
        <h2>Profile unavailable</h2>
        <p>{error ?? "This profile could not be loaded."}</p>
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

  const disabledAction = (): void => notify("Anonymous viewer — login actions are disabled.");

  return (
    <div>
      <section className="profile-head">
        <button
          type="button"
          className={`avatar-ring${profile.hasStory && !profile.isPrivate ? " has-story" : " no-story"}`}
          onClick={() => setShowPic(true)}
          aria-label={`View ${profile.username} profile picture enlarged`}
          title="View profile picture"
        >
          <img src={mediaUrl(profile.profilePicUrl)} alt={`${profile.username} profile`} />
          <span className="avatar-expand" aria-hidden="true">
            <ExpandIcon width={15} height={15} />
          </span>
        </button>
        <div className="profile-meta">
          <div className="profile-title-row">
            <h1 className="profile-username">
              {profile.username}
              {profile.isVerified && <VerifiedIcon width={16} height={16} />}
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
            <li>
              <span>
                <strong>{formatCount(profile.mediaCount)}</strong> posts
              </span>
            </li>
            <li>
              <span>
                <strong>{formatCount(profile.followers)}</strong> followers
              </span>
            </li>
            <li>
              <span>
                <strong>{formatCount(profile.following)}</strong> following
              </span>
            </li>
          </ul>
          <div className="bio-wrap">
            {profile.fullName.length > 0 && <p className="bio"><span className="name">{profile.fullName}</span></p>}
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
                  onClick={() => onStory({ type: "highlight", id: h.id, title: h.title, cover: h.coverUrl, username: profile.username, avatar: profile.profilePicUrl })}
                >
                  <img src={mediaUrl(h.coverUrl)} alt="" />
                  <span>{h.title}</span>
                </button>
              ))}
            </section>
          )}

          <nav className="tabs" aria-label="Profile tabs">
            {TABS.map((t) => (
              <button
                key={t.name}
                type="button"
                className={`tab${tab === t.name ? " active" : ""}`}
                onClick={() => {
                  if (tab !== t.name) {
                    setTab(t.name);
                    void loadTab(t.name);
                  }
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
            <>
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
                    <img src={mediaUrl(item.thumbnailUrl)} alt="" loading="lazy" />
                    {(item.kind === "reel" || item.kind === "video") && (
                      <span className="tile-badge">
                        <ReelsIcon width={20} height={20} />
                      </span>
                    )}
                    {item.kind === "carousel" && (
                      <span className="tile-badge">
                        <CarouselIcon width={20} height={20} />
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
              <div ref={sentinelRef} />
              {loadingMore && <p className="grid-note">Loading more…</p>}
              {partial && !loadingMore && <p className="grid-note">More {tab} are unavailable for logged-out viewing right now. Showing what Instagram returned.</p>}
            </>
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
          onClick={() => setShowPic(false)}
        >
          <button
            type="button"
            className="overlay-close"
            onClick={() => setShowPic(false)}
            aria-label="Close profile picture"
          >
            <XIcon />
          </button>
          <figure className="pic-viewer" onClick={(e) => e.stopPropagation()}>
            <img src={mediaUrl(profile.profilePicUrl)} alt={`${profile.username} profile picture enlarged`} />
            <figcaption>
              <span>@{profile.username}</span>
              {profile.hasStory && !profile.isPrivate && (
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
