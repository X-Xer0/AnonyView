import { memo, useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState, type KeyboardEvent } from "react";
import type { MediaSummary, ProfileDTO, TabName } from "../../../shared/types";
import { api, mediaUrl } from "../api";
import type { ApiError } from "../errors";
import { initialFeed, reduceFeed, type Feed } from "../feed";
import { countLabel, formatCount, formatTime, sourceLabel, tileLabel } from "../format";
import type { Viewer } from "../routes";
import { Dialog } from "./Dialog";
import { Failure } from "./Feedback";
import { CarouselIcon, CommentIcon, ExpandIcon, GridIcon, HeartIcon, LockIcon, ReelsIcon, TagIcon, VerifiedIcon } from "./Icons";
import { MediaImage } from "./MediaImage";
import { PostModal } from "./PostModal";
import { ReelView } from "./ReelView";
import { StoryViewer } from "./StoryViewer";
import { subscribe } from "./useResource";

interface Props {
  username: string;
  tab: TabName;
  viewer: Viewer | null;
  refresh: number;
  onTabChange: (tab: TabName) => void;
  onOpen: (viewer: Viewer) => void;
  onClose: () => void;
  onVisit: (username: string) => void;
}

const tabs = [
  { name: "posts", label: "Posts", Icon: GridIcon },
  { name: "reels", label: "Reels", Icon: ReelsIcon },
  { name: "tagged", label: "Tagged", Icon: TagIcon },
] as const;

function Tabs({ tab, onTabChange }: Pick<Props, "tab" | "onTabChange">) {
  const [focused, setFocused] = useState(tab);
  useEffect(() => setFocused(tab), [tab]);

  function move(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const next = event.key === "ArrowRight" ? (index + 1) % tabs.length
      : event.key === "ArrowLeft" ? (index + tabs.length - 1) % tabs.length
        : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : null;
    if (next === null) return;
    event.preventDefault();
    document.getElementById("tab-" + tabs[next]?.name)?.focus();
  }

  return (
    <div className="tabs" role="tablist" aria-label="Profile tabs"
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(tab); }}>
      {tabs.map(({ name, label, Icon }, index) => (
        <button type="button" role="tab" key={name} id={"tab-" + name} aria-selected={tab === name}
          aria-controls={"panel-" + name} tabIndex={focused === name ? 0 : -1}
          className={`tab${tab === name ? " active" : ""}`} onKeyDown={(event) => move(event, index)}
          onFocus={() => setFocused(name)} onClick={() => { if (tab !== name) onTabChange(name); }}>
          <Icon width={17} height={17} />
          <span>{label}{name === "tagged" && <small>Login only</small>}</span>
        </button>
      ))}
    </div>
  );
}

function Header({ profile, onOpen, refresh }: {
  profile: ProfileDTO;
  onOpen: Props["onOpen"];
  refresh: (() => void) | null;
}) {
  const { username, isPrivate, storyStatus } = profile;
  return (
    <>
      <section className="profile-head">
        {!isPrivate && (
          <div className="avatar-wrap">
            <button type="button" className={`avatar-ring ${storyStatus === "reported" ? "has-story" : "no-story"}`}
              aria-label={`${storyStatus === "reported" ? "View" : "Check"} ${username} story`}
              title={storyStatus === "reported" ? "View story" : "Check for public stories"}
              onClick={() => onOpen({ type: "story" })}>
              <MediaImage src={mediaUrl(profile.profilePicUrl)} alt="" />
            </button>
            <button type="button" className="avatar-expand" onClick={() => onOpen({ type: "picture" })}
              aria-label={`View ${username} profile picture enlarged`} title="Enlarge profile picture">
              <ExpandIcon width={18} height={18} />
            </button>
          </div>
        )}
        <div className="profile-title-row">
          <h1 className="profile-username">
            <bdi>{username}</bdi>
            {profile.isVerified && <><VerifiedIcon width={18} height={18} /><span className="sr-only">Verified</span></>}
          </h1>
          {refresh && <button type="button" className="btn-secondary" onClick={refresh}>Refresh</button>}
        </div>
        {!isPrivate && (
          <>
            <ul className="counts">
              {([["post", profile.mediaCount], ["follower", profile.followers], ["following", profile.following]] as const)
                .map(([name, count]) => (
                  <li key={name}><strong>{formatCount(count)}</strong> {name === "following" ? name : countLabel(count, name)}</li>
                ))}
            </ul>
            <div className="bio-wrap">
              {profile.fullName && <p className="bio" dir="auto"><strong>{profile.fullName}</strong></p>}
              {profile.biography && <p className="bio" dir="auto">{profile.biography}</p>}
            </div>
          </>
        )}
      </section>
      {!isPrivate && profile.highlights.length > 0 && (
        <section className="highlights" aria-label="Highlights">
          {profile.highlights.map(({ id, title, coverUrl }, index) => (
            <button key={id} className="highlight-item" type="button" onClick={() => onOpen({ type: "highlight", id })}
              aria-label={`Highlight ${index + 1}${title && ", " + title}`}>
              <MediaImage src={mediaUrl(coverUrl)} alt="" loading="lazy" />
              <bdi>{title || "Highlight " + (index + 1)}</bdi>
            </button>
          ))}
        </section>
      )}
      {profile.highlightsPartial && <p role="status">Some highlights are missing from this preview.</p>}
    </>
  );
}

const Tile = memo(function Tile({ item, index, onOpen }: { item: MediaSummary; index: number; onOpen: Props["onOpen"] }) {
  const [hover, setHover] = useState(false);
  return (
    <button className="tile" onPointerEnter={() => setHover(true)} onPointerLeave={() => setHover(false)}
      onFocus={() => setHover(true)} onBlur={() => setHover(false)} type="button" onClick={(event) => {
      event.currentTarget.focus({ preventScroll: true });
      onOpen({ type: item.kind === "reel" ? "reel" : "post", code: item.code });
    }} aria-label={tileLabel(item, index)}>
      <MediaImage src={mediaUrl(item.thumbnailUrl)} loading="lazy" alt="" />
      {item.kind !== "image" && <span className="tile-badge">
        {item.kind === "carousel" ? <CarouselIcon width={18} height={18} /> : <ReelsIcon width={18} height={18} />}
      </span>}
      {hover && (item.likeCount !== null || item.commentCount !== null) && (
        <span className="tile-hover" aria-hidden="true">
          {item.likeCount !== null && <span className="stat"><HeartIcon width={18} height={18} />{formatCount(item.likeCount)}</span>}
          {item.commentCount !== null && <span className="stat"><CommentIcon width={18} height={18} />{formatCount(item.commentCount)}</span>}
        </span>
      )}
    </button>
  );
});

function ViewerOverlay({ viewer, state, onOpen, onClose, onInvalidOwner }: Pick<Props, "onOpen" | "onClose"> & {
  viewer: Viewer;
  state: Feed;
  onInvalidOwner: (error: ApiError) => void;
}) {
  const { profile } = state;
  if (profile && !profile.isPrivate) {
    if (viewer.type === "picture") return (
      <Dialog label="Profile picture" onClose={onClose}>
        <figure className="pic-viewer">
          <MediaImage src={mediaUrl(profile.profilePicUrl)} alt={`${profile.username} profile picture`} />
          <figcaption>
            <bdi>@{profile.username}</bdi>
            <button type="button" className="btn-primary" onClick={() => onOpen({ type: "story" })}>
              {profile.hasStory ? "View story" : "Check for stories"}
            </button>
          </figcaption>
        </figure>
      </Dialog>
    );
    const highlight = viewer.type === "highlight" ? profile.highlights.find(({ id }) => id === viewer.id) : null;
    if (viewer.type === "story" || highlight) {
      return <StoryViewer key={highlight?.id ?? "story"} profile={profile} highlight={highlight ?? null}
        onClose={onClose} onInvalidOwner={onInvalidOwner} />;
    }
    if (viewer.type === "post" && state.codes.has(viewer.code)) {
      return <PostModal key={viewer.code} kind="post" code={viewer.code} profile={profile} onClose={onClose} onInvalidOwner={onInvalidOwner} />;
    }
    if (viewer.type === "reel") {
      const reels = state.items.filter((item) => item.kind === "reel" || item.kind === "video");
      if (reels.some((item) => item.code === viewer.code)) return (
        <ReelView key={viewer.code} items={reels} startCode={viewer.code} profile={profile} onClose={onClose} onInvalidOwner={onInvalidOwner} />
      );
    }
  }
  return (
    <Dialog label="Viewer" onClose={onClose}>
      <div className="story-unavailable">
        <p role="status">{state.request ? "Checking the profile…" : "This item isn’t in the current public preview."}</p>
        <button className="btn-secondary" type="button" onClick={onClose}>Back to profile</button>
      </div>
    </Dialog>
  );
}

export function ProfileView({ username, tab, refresh, onTabChange, onVisit, onClose, viewer, onOpen }: Props) {
  const [state, dispatch] = useReducer(reduceFeed, tab, initialFeed);
  const { profile, request, phase, items, error, profileMeta } = state;
  const sentinel = useRef<HTMLDivElement>(null);
  const visited = useRef(false);
  const openViewer = useRef(onOpen);
  useLayoutEffect(() => { openViewer.current = onOpen; }, [onOpen]);
  const openTile = useCallback((next: Viewer) => openViewer.current(next), []);
  const refreshId = useRef(refresh);
  const invalidOwner = useCallback((error: ApiError) => dispatch({ type: "invalidOwner", error }), []);
  const suspended = viewer !== null;
  const automatic = phase === "ready" && !suspended && state.autoRemaining > 0;

  if (state.tab !== tab) dispatch({ type: "tab", tab });

  useLayoutEffect(() => {
    if (suspended) dispatch({ type: "suspend" });
  }, [suspended]);

  useEffect(() => {
    if (refresh !== refreshId.current) {
      refreshId.current = refresh;
      dispatch({ type: "refresh" });
    }
  }, [refresh]);

  useEffect(() => {
    if (!request) return;
    return subscribe((signal) => api.profile(username, tab, request, signal),
      (result) => dispatch({ type: "success", result, request }),
      (error) => dispatch({ type: "failure", error, request }));
  }, [username, tab, request]);

  useEffect(() => {
    if (!visited.current && profile && !profile.isPrivate && state.pages.length > 0) {
      visited.current = true;
      onVisit(username);
    }
  }, [username, profile, state.pages.length, onVisit]);

  useEffect(() => {
    if (!automatic || !sentinel.current || typeof IntersectionObserver === "undefined") return;
    let active = true;
    const observer = new IntersectionObserver((entries) => {
      if (active && entries.some((entry) => entry.isIntersecting)) dispatch({ type: "observe" });
    }, { rootMargin: "400px" });
    observer.observe(sentinel.current);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [automatic, state.cursor]);

  const loading = phase === "initial";
  const refreshFeed = () => dispatch({ type: "refresh" });
  return (
    <div className="profile">
      {profile ? <Header profile={profile} onOpen={onOpen} refresh={!request && phase !== "denied" && tab !== "tagged" ? refreshFeed : null} />
        : loading ? (
          <div className="profile-head" aria-hidden="true">
            <div className="avatar-wrap skeleton-avatar" />
            <div className="skeleton-lines" />
          </div>
        ) : <h1 className="profile-username"><bdi>@{username}</bdi></h1>}
      {profileMeta && <p className="source-line">Profile · {sourceLabel(profileMeta)}</p>}
      {profile?.isPrivate ? (
        <div className="private-note">
          <LockIcon width={30} height={30} />
          <div><strong>This profile is private</strong>Only public profiles are available.</div>
        </div>
      ) : (
        <>
          <Tabs tab={tab} onTabChange={onTabChange} />
          {tabs.filter((t) => t.name !== tab).map(({ name }) => (
            <div key={name} role="tabpanel" hidden id={"panel-" + name} aria-labelledby={"tab-" + name} />
          ))}
          <section role="tabpanel" tabIndex={0} id={"panel-" + tab} aria-labelledby={"tab-" + tab}>
            <div role="status" aria-atomic="true">
              <span className="sr-only">
                {loading ? "Loading profile" : phase === "appending" ? "Loading more" : `${items.length} ${tab} loaded`}
              </span>
              {state.staleSince !== null && <p className="grid-note">Includes older data from {formatTime(state.staleSince)}.</p>}
              {state.partial && <p className="grid-note">This {tab} preview is incomplete.</p>}
            </div>
            {phase === "unsupported" ? (
              <div className="state-box"><h2>Tagged posts require a login</h2><p>AnonyView only shows public posts and reels.</p></div>
            ) : items.length > 0 ? (
              <div className="grid">
                {items.map((item, index) => <Tile key={item.code} item={item} index={index} onOpen={openTile} />)}
              </div>
            ) : loading ? (
              <div className="grid" aria-busy="true">
                {Array.from({ length: 9 }, (_, i) => <div key={i} className="skeleton-tile" />)}
              </div>
            ) : phase === "exhausted" && !state.partial ? (
              <div className="state-box"><h2>No {tab} to show</h2></div>
            ) : null}
            {error && <div className="state-box">
              <h2>{items.length ? `Couldn’t load more ${tab}` : "Profile unavailable"}</h2>
              <Failure error={error} retry={() => dispatch({ type: "manual" })} help />
            </div>}
            {phase === "ready" && (
              <div className="grid-note" ref={sentinel}>
                <button type="button" className="btn-secondary load-more" onClick={() => dispatch({ type: "manual" })}>Load more</button>
              </div>
            )}
            {phase === "appending" && <p className="grid-note">Loading more…</p>}
            {state.pages.length > 0 && <p className="source-line">{tab === "posts" ? "Posts" : "Reels"} · {[...new Set(state.pages.map(sourceLabel))].join(", ")}</p>}
          </section>
        </>
      )}
      {viewer && <ViewerOverlay viewer={viewer} state={state} onOpen={onOpen} onClose={onClose} onInvalidOwner={invalidOwner} />}
    </div>
  );
}
