import { useEffect, useState } from "react";
import type { MediaDetailDTO } from "../../../shared/types";
import { api, ApiError, mediaUrl } from "../api";
import { formatCount, formatDate } from "../format";
import { BookmarkIcon, ChevronLeft, ChevronRight, CommentIcon, HeartIcon, ShareIcon, XIcon } from "./Icons";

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

  useEffect(() => {
    let cancelled = false;
    setPost(null);
    setError(null);
    setIndex(0);
    api
      .post(code, kind)
      .then((detail) => {
        if (!cancelled) setPost(detail);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof ApiError ? err.message : "Could not load this post.");
      });
    return () => {
      cancelled = true;
    };
  }, [code, kind]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") onClose();
      if (post === null) return;
      if (e.key === "ArrowRight") setIndex((i) => Math.min(i + 1, post.items.length - 1));
      if (e.key === "ArrowLeft") setIndex((i) => Math.max(i - 1, 0));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, post]);

  const disabled = (): void => notify("Anonymous viewer — login actions are disabled.");
  const item = post?.items[index];

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="Post">
      <button type="button" className="overlay-close" onClick={onClose} aria-label="Close post">
        <XIcon />
      </button>
      <div className="post-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="post-media">
          {error !== null && (
            <div className="state-box" role="alert">
              <h2>Post unavailable</h2>
              <p>{error}</p>
            </div>
          )}
          {post === null && error === null && <p style={{ color: "#fff" }}>Loading post…</p>}
          {item !== undefined &&
            (item.type === "video" ? (
              <video key={item.url} src={mediaUrl(item.url)} controls autoPlay playsInline loop />
            ) : (
              <img key={item.url} src={mediaUrl(item.url)} alt="" />
            ))}
          {post !== null && post.items.length > 1 && (
            <>
              {index > 0 && (
                <button type="button" className="carousel-btn prev" onClick={() => setIndex(index - 1)} aria-label="Previous item">
                  <ChevronLeft width={20} height={20} />
                </button>
              )}
              {index < post.items.length - 1 && (
                <button type="button" className="carousel-btn next" onClick={() => setIndex(index + 1)} aria-label="Next item">
                  <ChevronRight width={20} height={20} />
                </button>
              )}
              <div className="carousel-dots" aria-hidden="true">
                {post.items.map((_, i) => (
                  <span key={i} className={i === index ? "on" : ""} />
                ))}
              </div>
            </>
          )}
        </div>
        <aside className="post-side">
          <div className="post-side-head">
            {avatar.length > 0 && <img src={mediaUrl(avatar)} alt="" />}
            <span>{username}</span>
            <span style={{ color: "var(--muted)", fontWeight: 400 }}>•</span>
            <button type="button" onClick={disabled} style={{ border: 0, background: "none", color: "var(--accent)", fontWeight: 600, padding: 0 }}>
              Follow
            </button>
          </div>
          <div className="post-caption">
            {post === null ? (
              <span style={{ color: "var(--muted)" }}>Loading…</span>
            ) : post.caption.length > 0 ? (
              <>
                <span className="who">{username} </span>
                {post.caption}
              </>
            ) : (
              <span style={{ color: "var(--muted)" }}>No caption.</span>
            )}
          </div>
          <p className="post-note">Comments need login in the anonymous viewer.</p>
          <div className="post-actions">
            <button type="button" className="icon-btn" onClick={disabled} aria-label="Like">
              <HeartIcon />
            </button>
            <button type="button" className="icon-btn" onClick={disabled} aria-label="Comment">
              <CommentIcon />
            </button>
            <button type="button" className="icon-btn" onClick={disabled} aria-label="Share">
              <ShareIcon />
            </button>
            <span className="spacer" />
            <button type="button" className="icon-btn" onClick={disabled} aria-label="Save">
              <BookmarkIcon />
            </button>
          </div>
          <div className="post-counts">
            {post !== null && post.likeCount !== null && <span>{formatCount(post.likeCount)} likes</span>}
            {post !== null && <span className="date">{formatDate(post.takenAt)}</span>}
          </div>
        </aside>
      </div>
    </div>
  );
}
