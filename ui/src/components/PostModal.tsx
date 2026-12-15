import { useEffect, useRef, useState } from "react";
import type { MediaDetailDTO } from "../../../shared/types";
import { api, ApiError, LOGIN_DISABLED, mediaUrl } from "../api";
import { formatCount, formatDate } from "../format";
import { BookmarkIcon, ChevronLeft, ChevronRight, CommentIcon, HeartIcon, ShareIcon, XIcon } from "./Icons";
import { MediaImage } from "./MediaImage";
import { useDialog } from "./useDialog";

interface Props {
  code: string;
  kind: "post" | "reel";
  username: string;
  avatar: string;
  notify: (message: string) => void;
  onClose: () => void;
}

export function PostModal({ code, kind, username, avatar, notify, onClose }: Props) {
  const [post, setPost] = useState<MediaDetailDTO | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [retryNonce, setRetryNonce] = useState(0);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  useDialog(dialogRef, onClose);

  useEffect(() => {
    const controller = new AbortController();
    setPost(null);
    setError(null);
    setIndex(0);
    api
      .post(code, kind, controller.signal)
      .then((detail) => {
        setPost(detail);
      })
      .catch((err: unknown) => {
        if (err instanceof ApiError && err.code === "aborted") return;
        setError(err instanceof ApiError ? err.message : "Could not load this post.");
      });
    return () => controller.abort();
  }, [code, kind, retryNonce]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (post === null) return;
      if (e.key === "ArrowRight") setIndex((i) => Math.min(i + 1, post.items.length - 1));
      if (e.key === "ArrowLeft") setIndex((i) => Math.max(i - 1, 0));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [post]);

  // Video autoplay: try sound first; browsers that block it get a muted start (controls remain).
  useEffect(() => {
    const video = videoRef.current;
    if (video === null) return;
    video.play().catch(() => {
      video.muted = true;
      video.play().catch(() => undefined);
    });
  }, [post, index]);

  const disabled = (): void => notify(LOGIN_DISABLED);
  const item = post?.items[index];
  const dateLabel = formatDate(post?.takenAt ?? null);

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="Post" ref={dialogRef} onClick={onClose}>
      <button type="button" className="overlay-close" onClick={onClose} aria-label="Close post">
        <XIcon />
      </button>
      <div className="post-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="post-media">
          {error !== null && (
            <div className="state-box" role="alert">
              <h2>Post unavailable</h2>
              <p>{error}</p>
              <button type="button" className="btn-secondary" onClick={() => setRetryNonce((n) => n + 1)}>
                Try again
              </button>
            </div>
          )}
          {post === null && error === null && <p style={{ color: "#fff" }}>Loading post…</p>}
          {post !== null && post.items.length === 0 && error === null && (
            <div className="state-box">
              <h2>No playable media</h2>
              <p>This post contained no image or video that logged-out viewing can reach.</p>
            </div>
          )}
          {item !== undefined &&
            (item.type === "video" ? (
              <video key={item.url} ref={videoRef} src={mediaUrl(item.url)} controls playsInline loop />
            ) : (
              <MediaImage key={item.url} src={mediaUrl(item.url)} alt={username.length > 0 ? `Post by ${username}` : "Post"} />
            ))}
          {post !== null && post.items.length > 1 && (
            <>
              {index > 0 && (
                <button
                  type="button"
                  className="carousel-btn prev"
                  onClick={() => setIndex((i) => Math.max(i - 1, 0))}
                  aria-label="Previous item"
                >
                  <ChevronLeft width={20} height={20} />
                </button>
              )}
              {index < post.items.length - 1 && (
                <button
                  type="button"
                  className="carousel-btn next"
                  onClick={() => setIndex((i) => Math.min(i + 1, post.items.length - 1))}
                  aria-label="Next item"
                >
                  <ChevronRight width={20} height={20} />
                </button>
              )}
              <div className="carousel-dots" aria-hidden="true">
                {post.items.map((_, i) => (
                  <span key={i} className={i === index ? "on" : ""} />
                ))}
              </div>
              <span className="sr-only" aria-live="polite">
                Item {index + 1} of {post.items.length}
              </span>
            </>
          )}
        </div>
        <aside className="post-side">
          {username.length > 0 && (
            <div className="post-side-head">
              {avatar.length > 0 && <MediaImage src={mediaUrl(avatar)} alt="" />}
              <span>{username}</span>
              <span style={{ color: "var(--muted)", fontWeight: 400 }}>•</span>
              <button
                type="button"
                onClick={disabled}
                style={{ border: 0, background: "none", color: "var(--accent)", fontWeight: 600, padding: 0 }}
              >
                Follow
              </button>
            </div>
          )}
          <div className="post-caption">
            {post === null ? (
              <span style={{ color: "var(--muted)" }}>Loading…</span>
            ) : post.caption.length > 0 ? (
              <>
                {username.length > 0 && <span className="who">{username} </span>}
                {post.caption}
              </>
            ) : (
              <span style={{ color: "var(--muted)" }}>No caption.</span>
            )}
          </div>
          <p className="post-note">Comments need login in the anonymous viewer.</p>
          <div className="post-actions">
            {(
              [
                ["Like", HeartIcon],
                ["Comment", CommentIcon],
                ["Share", ShareIcon],
              ] as const
            ).map(([label, Icon]) => (
              <button key={label} type="button" className="icon-btn" onClick={disabled} aria-label={label}>
                <Icon />
              </button>
            ))}
            <span className="spacer" />
            <button type="button" className="icon-btn" onClick={disabled} aria-label="Save">
              <BookmarkIcon />
            </button>
          </div>
          <div className="post-counts">
            {post !== null && post.likeCount !== null && <span>{formatCount(post.likeCount)} likes</span>}
            {dateLabel.length > 0 && <span className="date">{dateLabel}</span>}
          </div>
        </aside>
      </div>
    </div>
  );
}
