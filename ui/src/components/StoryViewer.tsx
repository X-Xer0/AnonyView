import { useEffect, useRef, useState } from "react";
import type { StoryItemDTO, StoryResultDTO } from "../../../shared/types";
import { api, ApiError, mediaUrl } from "../api";
import type { StoryTarget } from "./ProfileView";
import { XIcon } from "./Icons";
import { MediaImage } from "./MediaImage";
import { useDialog } from "./useDialog";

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
  const [playNonce, setPlayNonce] = useState(0);
  const [mediaReady, setMediaReady] = useState(false);
  const [videoDuration, setVideoDuration] = useState<number | null>(null);
  const [reducedMotion] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches,
  );
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  useDialog(dialogRef, onClose);

  useEffect(() => {
    const controller = new AbortController();
    setLoad({ phase: "loading" });
    setIndex(0);
    setPlayNonce(0);
    const request = target.type === "story" ? api.story(target.username, controller.signal) : api.highlight(target.id, controller.signal);
    request
      .then((res: StoryResultDTO) => {
        if (!res.available) setLoad({ phase: "unavailable", reason: res.reason });
        else if (res.items.length === 0) setLoad({ phase: "unavailable", reason: "No story items were returned for this profile." });
        else setLoad({ phase: "ready", items: res.items });
      })
      .catch((err: unknown) => {
        if (err instanceof ApiError && err.code === "aborted") return;
        setLoad({ phase: "unavailable", reason: "Story items need Instagram login in the anonymous viewer." });
      });
    return () => controller.abort();
  }, [target]);

  const current = load.phase === "ready" ? load.items[index] : undefined;

  // Restart the progress bar whenever the item (or a manual re-tap) changes.
  useEffect(() => {
    setMediaReady(false);
    setVideoDuration(null);
  }, [index, playNonce, current?.url]);

  // Video stories progress with the clip itself, not a fixed timer.
  useEffect(() => {
    const video = videoRef.current;
    if (video === null || current?.type !== "video") return;
    video.play().catch(() => {
      video.muted = true;
      video.play().catch(() => undefined);
    });
  }, [current, index]);

  const goTo = (next: number): void => {
    if (load.phase !== "ready") return;
    setIndex(Math.min(Math.max(next, 0), load.items.length - 1));
    setPlayNonce((n) => n + 1);
  };

  const avatar = target.avatar;
  const cover = target.type === "highlight" ? target.cover : "";
  const autoAdvance = !reducedMotion && mediaReady;

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="Story" ref={dialogRef}>
      <button type="button" className="overlay-close" onClick={onClose} aria-label="Close story">
        <XIcon />
      </button>
      <div className="story-box">
        {cover.length > 0 && load.phase !== "ready" && <MediaImage className="story-media" src={mediaUrl(cover)} alt="" />}
        {load.phase === "ready" && current !== undefined && (
          <>
            <div className="story-segments">
              {load.items.map((_, i) => {
                const isCurrent = i === index;
                const fillStyle =
                  isCurrent && reducedMotion
                    ? { width: "100%" }
                    : isCurrent && videoDuration !== null && current.type === "video"
                      ? { animationDuration: `${videoDuration}s` }
                      : undefined;
                return (
                  <div key={i} className={`story-segment${i < index ? " done" : ""}${isCurrent && autoAdvance ? " playing" : ""}`}>
                    <div
                      key={isCurrent ? `${index}:${playNonce}` : i}
                      className="fill"
                      style={fillStyle}
                      onAnimationEnd={
                        isCurrent && autoAdvance
                          ? () => {
                              if (current.type === "image" && index < load.items.length - 1) goTo(index + 1);
                            }
                          : undefined
                      }
                    />
                  </div>
                );
              })}
            </div>
            <div className="story-head">
              {avatar.length > 0 && <MediaImage src={mediaUrl(avatar)} alt="" />}
              <span>{target.username}</span>
            </div>
            {current.type === "video" ? (
              <video
                key={`video:${current.url}`}
                ref={videoRef}
                className="story-media"
                src={mediaUrl(current.url)}
                playsInline
                muted={reducedMotion}
                onLoadedMetadata={(e) => {
                  setMediaReady(true);
                  const d = e.currentTarget.duration;
                  setVideoDuration(Number.isFinite(d) && d > 0 ? d : null);
                }}
                onEnded={() => {
                  if (!reducedMotion && index < load.items.length - 1) goTo(index + 1);
                }}
              />
            ) : (
              <MediaImage
                key={`image:${current.url}`}
                className="story-media"
                src={mediaUrl(current.url)}
                alt={`Story by ${target.username}`}
                onLoad={() => setMediaReady(true)}
              />
            )}
            <button type="button" className="story-tap left" aria-label="Previous story item" onClick={() => goTo(index - 1)} />
            <button type="button" className="story-tap right" aria-label="Next story item" onClick={() => goTo(index + 1)} />
            {reducedMotion && <span className="sr-only">Autoplay is off because you prefer reduced motion. Tap to navigate.</span>}
          </>
        )}
        {load.phase === "loading" && <p>Loading…</p>}
        {load.phase === "unavailable" && (
          <div className="story-unavailable">
            {avatar.length > 0 && <MediaImage src={mediaUrl(avatar)} alt="" style={{ width: 64, height: 64, borderRadius: "50%", objectFit: "cover", margin: "0 auto 14px" }} />}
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
