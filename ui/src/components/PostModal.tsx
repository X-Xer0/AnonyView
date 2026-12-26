import { useCallback, useState } from "react";
import type { ProfileDTO } from "../../../shared/types";
import { api, mediaUrl } from "../api";
import type { ApiError } from "../errors";
import { countLabel, formatCount, formatDate, sourceLabel } from "../format";
import { Dialog } from "./Dialog";
import { Failure } from "./Feedback";
import { MediaImage } from "./MediaImage";
import { Player } from "./Player";
import { Position } from "./Position";
import { useResource } from "./useResource";

interface Props {
  code: string;
  kind: "post" | "reel";
  profile: ProfileDTO | null;
  onClose: () => void;
  onInvalidOwner?: (error: ApiError) => void;
}

export function PostModal({ code, kind, profile, onClose, onInvalidOwner }: Props) {
  const load = useCallback((signal: AbortSignal, refresh: boolean) =>
    api.post(code, kind, profile, signal, refresh), [code, kind, profile]);
  const { result, retry } = useResource(load, onInvalidOwner);
  const [index, setIndex] = useState(0);
  const [muted, setMuted] = useState(true);
  const post = result.phase === "ready" ? result.value.post : null;
  const total = post?.items.length ?? 0;
  const active = Math.max(0, Math.min(index, total - 1));
  const item = post?.items[active];
  const title = kind === "post" ? "Post" : "Reel";
  const move = (step: number) => {
    if (active + step >= 0 && active + step < total) setIndex(active + step);
  };

  return (
    <Dialog label={title} onClose={onClose} onMove={move}>
      <div className="post-dialog">
        <div className="post-media">
          {result.phase === "failed" && (
            <div className="state-box">
              <h2>{title} unavailable</h2>
              <Failure error={result.error} retry={retry} help />
            </div>
          )}
          {result.phase === "loading" && <p role="status">Loading {kind}…</p>}
          {item && <Player key={active} item={kind === "reel" && item.type === "image" ? { ...item, type: "poster" } : item}
            label={profile ? `${title} by ${profile.username}` : title} muted={muted} onMute={setMuted} retry={retry} />}
          {total > 1 && <Position index={active} total={total} move={move} noun="item" />}
        </div>
        {post && result.phase === "ready" && (
          <aside className="post-side">
            {profile && (
              <div className="post-side-head">
                <MediaImage src={mediaUrl(profile.profilePicUrl)} alt="" />
                <bdi>@{profile.username}</bdi>
              </div>
            )}
            <p dir="auto" className="post-caption">{post.caption || "No caption."}</p>
            <div className="post-counts">
              {post.likeCount !== null && <span>{formatCount(post.likeCount)} {countLabel(post.likeCount, "like")}</span>}
              {post.commentCount !== null && <span>{formatCount(post.commentCount)} {countLabel(post.commentCount, "comment")}</span>}
              <span>{formatDate(post.takenAt)}</span>
            </div>
            {post.partial && <p role="status">{post.missingCount ? `${post.missingCount} unavailable` : "Partial preview"}</p>}
            <p className="source-line">{sourceLabel(result.value)}</p>
          </aside>
        )}
      </div>
    </Dialog>
  );
}
