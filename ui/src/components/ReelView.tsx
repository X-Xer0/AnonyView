import { useCallback, useLayoutEffect, useRef, useState } from "react";
import type { MediaSummary, ProfileDTO } from "../../../shared/types";
import { api, mediaUrl } from "../api";
import type { ApiError } from "../errors";
import { sourceLabel } from "../format";
import { Dialog } from "./Dialog";
import { Failure } from "./Feedback";
import { MediaImage } from "./MediaImage";
import { Player } from "./Player";
import { Position } from "./Position";
import { useResource } from "./useResource";

interface Props {
  items: MediaSummary[];
  startCode: string;
  profile: ProfileDTO;
  onClose: () => void;
  onInvalidOwner: (error: ApiError) => void;
}

function ActiveReel({ code, profile, muted, onMute, onInvalidOwner }: Pick<Props, "profile" | "onInvalidOwner"> & {
  code: string;
  muted: boolean;
  onMute: (muted: boolean) => void;
}) {
  const load = useCallback((signal: AbortSignal, refresh: boolean) =>
    api.post(code, "reel", profile, signal, refresh), [code, profile]);
  const { result, retry } = useResource(load, onInvalidOwner);
  if (result.phase === "loading") return <p role="status">Loading reel…</p>;
  if (result.phase === "failed") return <Failure error={result.error} retry={retry} />;
  const { post } = result.value;
  const item = post.items.find((item) => item.type === "video") ?? post.items[0];
  return (
    <>
      {item && <Player item={item.type === "image" ? { ...item, type: "poster" } : item}
        label={`Reel by ${profile.username}`} muted={muted} onMute={onMute} retry={retry} />}
      <div className="reel-caption">
        <strong><bdi>@{profile.username}</bdi></strong>
        {post.caption && <p dir="auto">{post.caption}</p>}
        <p className="source-line">{post.partial && "Partial preview. "}{sourceLabel(result.value)}</p>
      </div>
    </>
  );
}

export function centerIndex(top: number, height: number, length: number): number {
  return height > 0 ? Math.max(0, Math.min(length - 1, Math.round(top / height))) : -1;
}

export function ReelView({ items, profile, startCode, onClose, onInvalidOwner }: Props) {
  const shell = useRef<HTMLDivElement>(null);
  const [muted, setMuted] = useState(true);
  const [index, setIndex] = useState(() => Math.max(0, items.findIndex((item) => item.code === startCode)));
  const start = Math.max(0, index - 2);
  const end = Math.min(items.length, index + 3);

  // All pages occupy one full scrollport. Center remains accurate when observer
  // batches omit unchanged entries or a fast swipe crosses multiple pages.
  useLayoutEffect(() => {
    const element = shell.current;
    if (!element) return;
    element.scrollTop = index * element.clientHeight;
    let height = element.clientHeight;
    const observer = new ResizeObserver(() => {
      if (element.clientHeight !== height) {
        height = element.clientHeight;
        element.scrollTop = index * height;
      }
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [index]);

  function move(step: number) {
    if (index + step >= 0 && index + step < items.length) setIndex(index + step);
  }

  return (
    <Dialog label="Reels" onClose={onClose} onMove={move}>
      <div className="reel-view">
        <div className="reel-shell" ref={shell} onScroll={(event) => {
          const element = event.currentTarget;
          const active = centerIndex(element.scrollTop, element.clientHeight, items.length);
          if (active >= 0) setIndex(active);
        }}>
          <div style={{ height: `${start * 100}%` }} />
          {items.slice(start, end).map((item, offset) => {
            const active = index === start + offset;
            return (
              <div key={item.code} className="reel-page" data-code={item.code} aria-hidden={!active}>
                {active ? <ActiveReel code={item.code} profile={profile} muted={muted} onMute={setMuted} onInvalidOwner={onInvalidOwner} />
                  : <MediaImage loading="lazy" src={mediaUrl(item.thumbnailUrl)} alt="" />}
              </div>
            );
          })}
          <div style={{ height: `${(items.length - end) * 100}%` }} />
        </div>
        <div className="reel-footer">
          <Position index={index} total={items.length} move={move} noun="reel" />
          {index === items.length - 1 && <button type="button" className="btn-secondary" onClick={onClose}>Return to grid</button>}
        </div>
      </div>
    </Dialog>
  );
}
