import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { MediaItemDTO, StoryItemDTO } from "../../../shared/types";
import { mediaUrl } from "../api";
import { MediaImage } from "./MediaImage";
import { VolumeOffIcon, VolumeOnIcon } from "./Icons";

const preference = "(prefers-reduced-motion: reduce)";
const prefersReduced = () => window.matchMedia(preference).matches;
const hidden = () => document.hidden;
function observeMotion(update: () => void) {
  const query = window.matchMedia(preference);
  query.addEventListener("change", update);
  return () => query.removeEventListener("change", update);
}
function observeVisibility(update: () => void) {
  document.addEventListener("visibilitychange", update);
  return () => document.removeEventListener("visibilitychange", update);
}

type Props = {
  item: MediaItemDTO | StoryItemDTO;
  label: string;
  muted: boolean;
  onMute: (muted: boolean) => void;
  retry: () => void;
  advance?: () => void;
};

function unavailable(message: string, retry?: () => void) {
  return (
    <div className="media-error">
      <p role="alert">{message}</p>
      {retry && <button type="button" className="btn-secondary btn-retry" onClick={retry}>Refresh media</button>}
    </div>
  );
}

/** Key the player by the item's position as well as the parent resource identity. */
export function Player({ item, label, muted, onMute, retry, advance }: Props) {
  const reduced = useSyncExternalStore(observeMotion, prefersReduced, () => true);
  const background = useSyncExternalStore(observeVisibility, hidden, () => true);
  const video = useRef<HTMLVideoElement>(null);
  const progress = useRef<HTMLProgressElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [playing, setPlaying] = useState(false);
  const [stillPaused, setStillPaused] = useState(false);
  const [ended, setEnded] = useState(false);
  const [replay, setReplay] = useState(0);
  const clip = item.type === "video";
  const still = !!advance && item.type === "image";
  const timed = clip || still;
  const stillPlaying = state === "ready" && !stillPaused && !reduced && !background && !ended;

  useEffect(() => {
    const element = video.current;
    if (!element) return;
    if (!reduced && !background) void element.play().catch(() => undefined);
    return () => element.pause();
  }, [reduced, background]);

  function finish() {
    setEnded(true);
    setPlaying(false);
    if (!reduced && !background) advance?.();
  }

  function play() {
    const element = video.current;
    if (!element) return;
    if (element.paused) void element.play().catch(() => undefined);
    else element.pause();
  }

  function restart() {
    setEnded(false);
    if (video.current) {
      video.current.currentTime = 0;
      void video.current.play().catch(() => undefined);
    } else {
      setReplay((n) => n + 1);
      setStillPaused(false);
    }
  }

  if (item.type === "missing" || !item.url) return unavailable("This item is unavailable. Choose another item.");
  if (state === "failed") return unavailable("The media link may have expired or this format can’t play here.", retry);

  return (
    <div className="player">
      <div className="player-content">
        {clip ? (
          <video ref={video} aria-label={label} controls playsInline muted={muted} crossOrigin="anonymous" preload="metadata"
            src={mediaUrl(item.url)}
            onLoadedMetadata={() => setState("ready")}
            onWaiting={() => setState("loading")}
            onCanPlay={() => setState("ready")}
            onPlay={() => { setPlaying(true); setEnded(false); }}
            onPlaying={() => setState("ready")}
            onPause={() => setPlaying(false)}
            onEnded={finish}
            onVolumeChange={(event) => onMute(event.currentTarget.muted)}
            onError={() => setState("failed")}
            onTimeUpdate={(event) => {
              const { currentTime, duration } = event.currentTarget;
              if (progress.current && Number.isFinite(duration) && duration > 0) progress.current.value = currentTime / duration;
            }} />
        ) : (
          <MediaImage src={mediaUrl(item.url)} alt={label}
            onLoad={() => setState("ready")} onError={() => setState("failed")} />
        )}
        {state === "loading" && <span className="buffering" role="status">{clip ? "Buffering…" : "Loading image…"}</span>}
        {item.type === "poster" && <span className="poster-note" role="status">Preview only. Video unavailable.</span>}
      </div>
      {advance && clip && <progress ref={progress} max={1} value={0} aria-label="Video progress" />}
      {still && !reduced && (
        <div className="story-progress" aria-hidden="true">
          <span key={replay} style={{ animationPlayState: stillPlaying ? "running" : "paused" }} onAnimationEnd={finish} />
        </div>
      )}
      {timed && (!reduced || clip) && (
        <div className="playback">
          <button type="button" onClick={clip ? play : () => setStillPaused(!stillPaused)} disabled={ended || state === "loading" && !clip}>
            {(clip ? playing : stillPlaying) ? "Pause" : "Play"}
          </button>
          <button type="button" onClick={restart}>Replay</button>
          {clip && (
            <button type="button" aria-label={muted ? "Unmute" : "Mute"} onClick={() => onMute(!muted)}>
              {muted ? <VolumeOffIcon /> : <VolumeOnIcon />}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
