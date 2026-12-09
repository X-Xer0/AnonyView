import { useEffect, useState } from "react";
import type { StoryItemDTO, StoryResultDTO } from "../../../shared/types";
import { api, mediaUrl } from "../api";
import type { StoryTarget } from "./ProfileView";
import { XIcon } from "./Icons";

interface Props {
  target: StoryTarget;
  onClose: () => void;
}

type LoadState =
  | { phase: "loading" }
  | { phase: "unavailable"; reason: string }
  | { phase: "ready"; items: StoryItemDTO[] };

export function StoryViewer({ target, onClose }: Props) {
  const [load, setLoad] = useState<LoadState>({ phase: "loading" });
  const [index, setIndex] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setLoad({ phase: "loading" });
    setIndex(0);
    const request = target.type === "story" ? api.story(target.username) : api.highlight(target.id);
    request
      .then((res: StoryResultDTO) => {
        if (cancelled) return;
        setLoad(res.available ? { phase: "ready", items: res.items } : { phase: "unavailable", reason: res.reason });
      })
      .catch(() => {
        if (!cancelled) setLoad({ phase: "unavailable", reason: "Story items need Instagram login in the anonymous viewer." });
      });
    return () => {
      cancelled = true;
    };
  }, [target]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") onClose();
      if (load.phase !== "ready") return;
      if (e.key === "ArrowRight") setIndex((i) => Math.min(i + 1, load.items.length - 1));
      if (e.key === "ArrowLeft") setIndex((i) => Math.max(i - 1, 0));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, load]);

  const avatar = target.avatar;
  const cover = target.type === "highlight" ? target.cover : "";
  const current = load.phase === "ready" ? load.items[index] : undefined;

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="Story">
      <button type="button" className="overlay-close" onClick={onClose} aria-label="Close story">
        <XIcon />
      </button>
      <div className="story-box">
        {cover.length > 0 && load.phase !== "ready" && <img className="story-media" src={mediaUrl(cover)} alt="" />}
        {load.phase === "ready" && current !== undefined && (
          <>
            <div className="story-segments">
              {load.items.map((_, i) => (
                <div key={i} className={`story-segment${i < index ? " done" : ""}${i === index ? " playing" : ""}`}>
                  <div
                    className="fill"
                    onAnimationEnd={() => {
                      if (index < load.items.length - 1) setIndex(index + 1);
                    }}
                  />
                </div>
              ))}
            </div>
            <div className="story-head">
              {avatar.length > 0 && <img src={mediaUrl(avatar)} alt="" />}
              <span>{target.username}</span>
            </div>
            {current.type === "video" ? (
              <video className="story-media" src={mediaUrl(current.url)} autoPlay muted playsInline loop />
            ) : (
              <img className="story-media" src={mediaUrl(current.url)} alt="" />
            )}
            <button
              type="button"
              className="story-tap left"
              aria-label="Previous story item"
              onClick={() => setIndex(Math.max(0, index - 1))}
            />
            <button
              type="button"
              className="story-tap right"
              aria-label="Next story item"
              onClick={() => setIndex(Math.min(load.items.length - 1, index + 1))}
            />
          </>
        )}
        {load.phase === "loading" && <p>Loading…</p>}
        {load.phase === "unavailable" && (
          <div className="story-unavailable">
            {avatar.length > 0 && (
              <img
                src={mediaUrl(avatar)}
                alt=""
                style={{ width: 64, height: 64, borderRadius: "50%", objectFit: "cover", margin: "0 auto 14px" }}
              />
            )}
            <p>{load.reason}</p>
            <button type="button" className="btn-secondary" onClick={onClose}>
              Back to profile
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
