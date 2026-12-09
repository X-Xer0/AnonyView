import { useEffect, useRef, useState } from "react";
import type { MediaDetailDTO, MediaSummary, ProfileDTO } from "../../../shared/types";
import { api, mediaUrl } from "../api";
import { formatCount } from "../format";
import { CommentIcon, HeartIcon, ShareIcon, VolumeOffIcon, VolumeOnIcon, XIcon } from "./Icons";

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
  username,
  notify,
}: {
  item: MediaSummary;
  active: boolean;
  username: string;
  notify: (m: string) => void;
}) {
  const [detail, setDetail] = useState<MediaDetailDTO | null>(null);
  const [failed, setFailed] = useState(false);
  const [muted, setMuted] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (!active || detail !== null || failed) return;
    let cancelled = false;
    api
      .post(item.code, "reel")
      .then((d) => {
        if (!cancelled) setDetail(d);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [active, detail, failed, item.code]);

  useEffect(() => {
    const video = videoRef.current;
    if (video === null) return;
    if (active) {
      video.muted = muted;
      void video.play().catch(() => {
        // Browsers block unmuted autoplay without engagement; fall back to muted playback.
        setMuted(true);
        video.muted = true;
        void video.play().catch(() => undefined);
      });
    } else {
      video.pause();
    }
  }, [active, detail, muted]);

  const disabled = (): void => notify("Anonymous viewer — login actions are disabled.");
  const videoItem = detail?.items.find((i) => i.type === "video") ?? detail?.items[0];

  return (
    <div className="reel-page" data-code={item.code}>
      {videoItem !== undefined && videoItem.type === "video" ? (
        <video ref={videoRef} src={mediaUrl(videoItem.url)} loop playsInline />
      ) : (
        <img src={mediaUrl(item.thumbnailUrl)} alt="" />
      )}
      {failed && (
        <p style={{ position: "absolute", color: "#fff", background: "rgb(0 0 0 / 60%)", padding: "8px 14px", borderRadius: 8 }}>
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
        <button
          type="button"
          className="icon-btn"
          aria-label={muted ? "Unmute reel" : "Mute reel"}
          onClick={() => setMuted((m) => !m)}
        >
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
  const [activeCode, setActiveCode] = useState(startCode);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    const shell = shellRef.current;
    if (shell === null) return;
    const page = shell.querySelector<HTMLElement>(`[data-code="${CSS.escape(startCode)}"]`);
    page?.scrollIntoView();
  }, [startCode]);

  useEffect(() => {
    const shell = shellRef.current;
    if (shell === null) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const code = (entry.target as HTMLElement).dataset["code"];
            if (code !== undefined) setActiveCode(code);
          }
        }
      },
      { root: shell, threshold: 0.6 },
    );
    shell.querySelectorAll(".reel-page").forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, [items]);

  return (
    <div className="overlay" role="dialog" aria-modal="true" aria-label="Reels">
      <button type="button" className="overlay-close" onClick={onClose} aria-label="Close reels">
        <XIcon />
      </button>
      <div className="reel-shell" ref={shellRef}>
        {items.map((item) => (
          <ReelPage key={item.code} item={item} active={item.code === activeCode} username={profile.username} notify={notify} />
        ))}
      </div>
    </div>
  );
}
