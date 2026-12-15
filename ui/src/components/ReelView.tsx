import { useEffect, useRef, useState } from "react";
import type { MediaDetailDTO, MediaSummary, ProfileDTO } from "../../../shared/types";
import { api, ApiError, LOGIN_DISABLED, mediaUrl } from "../api";
import { formatCount } from "../format";
import { CommentIcon, HeartIcon, ShareIcon, VolumeOffIcon, VolumeOnIcon, XIcon } from "./Icons";
import { MediaImage } from "./MediaImage";
import { useDialog } from "./useDialog";

interface Props {
  items: MediaSummary[];
  startCode: string;
  profile: ProfileDTO;
  notify: (message: string) => void;
  onClose: () => void;
}

function ReelPage({
  item,
  active,
  near,
  username,
  muted,
  onToggleMute,
  notify,
}: {
  item: MediaSummary;
  active: boolean;
  near: boolean;
  username: string;
  muted: boolean;
  onToggleMute: (forceMuted?: boolean) => void;
  notify: (m: string) => void;
}) {
  const [detail, setDetail] = useState<MediaDetailDTO | null>(null);
  const [failed, setFailed] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const activeRef = useRef(active);
  activeRef.current = active;
  const wasActive = useRef(false);

  // Retry a failed reel once when it becomes active again.
  useEffect(() => {
    if (active && !wasActive.current && failed) setFailed(false);
    wasActive.current = active;
  }, [active, failed]);

  useEffect(() => {
    if (!active || detail !== null || failed) return;
    const controller = new AbortController();
    api
      .post(item.code, "reel", controller.signal)
      .then((d) => setDetail(d))
      .catch((err: unknown) => {
        if (err instanceof ApiError && err.code === "aborted") return;
        setFailed(true);
      });
    return () => controller.abort();
  }, [active, detail, failed, item.code]);

  useEffect(() => {
    const video = videoRef.current;
    if (video === null) return;
    if (!active) {
      video.pause();
      return;
    }
    video.muted = muted;
    video.play().catch((err: unknown) => {
      // pause() interrupting a pending play() rejects with AbortError — not an autoplay block.
      if (err instanceof Error && err.name === "AbortError") return;
      if (!activeRef.current) return;
      video.muted = true;
      onToggleMute(true);
      video.play().catch(() => undefined);
    });
  }, [active, detail, muted, onToggleMute]);

  const disabled = (): void => notify(LOGIN_DISABLED);
  const videoItem = detail?.items.find((i) => i.type === "video") ?? detail?.items[0];
  const showVideo = videoItem !== undefined && videoItem.type === "video" && (active || near);

  return (
    <div className="reel-page" data-code={item.code}>
      {showVideo ? (
        <video
          ref={videoRef}
          src={mediaUrl(videoItem.url)}
          loop
          playsInline
          muted={muted}
          preload={active ? "auto" : "metadata"}
        />
      ) : (
        <MediaImage src={mediaUrl(item.thumbnailUrl)} alt="" />
      )}
      {failed && (
        <p
          style={{
            position: "absolute",
            color: "#fff",
            background: "rgb(0 0 0 / 60%)",
            padding: "8px 14px",
            borderRadius: 8,
          }}
        >
          This reel needs login or is unavailable right now.
        </p>
      )}
      <div className="reel-side">
        <button type="button" className="icon-btn" onClick={disabled} aria-label="Like">
          <HeartIcon width={30} height={30} />
          <span>{formatCount(detail?.likeCount ?? item.likeCount)}</span>
        </button>
        <button type="button" className="icon-btn" onClick={disabled} aria-label="Comment">
          <CommentIcon width={30} height={30} />
          <span>{formatCount(detail?.commentCount ?? item.commentCount)}</span>
        </button>
        <button type="button" className="icon-btn" onClick={disabled} aria-label="Share">
          <ShareIcon width={28} height={28} />
        </button>
        <button type="button" className="icon-btn" aria-label={muted ? "Unmute reel" : "Mute reel"} onClick={() => onToggleMute()}>
          {muted ? <VolumeOffIcon width={28} height={28} /> : <VolumeOnIcon width={28} height={28} />}
          <span>{muted ? "Muted" : "Sound"}</span>
        </button>
      </div>
      <div className="reel-caption">
        <strong>{username}</strong>
        {detail !== null && detail.caption.length > 0 && <div style={{ marginTop: 4 }}>{detail.caption}</div>}
      </div>
    </div>
  );
}

export function ReelView({ items, startCode, profile, notify, onClose }: Props) {
  const shellRef = useRef<HTMLDivElement | null>(null);
  const dialogRef = useRef<HTMLDivElement | null>(null);
  useDialog(dialogRef, onClose);
  const [muted, setMuted] = useState(false);
  const startKnown = items.some((i) => i.code === startCode);
  const [activeCode, setActiveCode] = useState(startKnown ? startCode : (items[0]?.code ?? startCode));
  const activeIndex = Math.max(
    0,
    items.findIndex((i) => i.code === activeCode),
  );

  const handleMute = (forceMuted?: boolean): void => {
    setMuted((m) => (forceMuted !== undefined ? forceMuted : !m));
  };

  useEffect(() => {
    const shell = shellRef.current;
    if (shell === null) return;
    const pages = shell.querySelectorAll<HTMLElement>(".reel-page");
    const found: HTMLElement[] = [];
    pages.forEach((el) => {
      if (el.dataset["code"] === startCode) found.push(el);
    });
    found[0]?.scrollIntoView();
  }, [startCode]);

  useEffect(() => {
    const shell = shellRef.current;
    if (shell === null) return;
    const observer = new IntersectionObserver(
      (entries) => {
        let best: IntersectionObserverEntry | null = null;
        for (const entry of entries) {
          if (best === null || entry.intersectionRatio > best.intersectionRatio) best = entry;
        }
        if (best !== null && best.intersectionRatio > 0.3) {
          const code = (best.target as HTMLElement).dataset["code"];
          if (code !== undefined) setActiveCode(code);
        }
      },
      { root: shell, threshold: [0, 0.25, 0.5, 0.75, 1] },
    );
    shell.querySelectorAll(".reel-page").forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [items]);

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="Reels" ref={dialogRef}>
      <button type="button" className="overlay-close" onClick={onClose} aria-label="Close reels">
        <XIcon />
      </button>
      <div className="reel-shell" ref={shellRef}>
        {items.map((item, i) => (
          <ReelPage
            key={item.code}
            item={item}
            active={item.code === activeCode}
            near={Math.abs(i - activeIndex) <= 1}
            username={profile.username}
            muted={muted}
            onToggleMute={handleMute}
            notify={notify}
          />
        ))}
      </div>
    </div>
  );
}
