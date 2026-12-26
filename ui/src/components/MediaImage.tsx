import { useState } from "react";

interface Props {
  /** A proxy URL or the empty string. */
  src: string;
  alt: string;
  className?: string;
  loading?: "lazy" | "eager";
  onLoad?: () => void;
  onError?: () => void;
}

export function MediaImage({ src, alt, className, loading, onLoad, onError }: Props) {
  const [failed, setFailed] = useState<string | null>(null);
  if (!src || failed === src) {
    return (
      <span className={`media-placeholder ${className ?? ""}`} aria-hidden={!alt}
        role={alt ? "img" : undefined} aria-label={alt ? `${alt} unavailable` : undefined}>
        <svg aria-hidden="true" viewBox="0 0 24 24" width="24" height="24" stroke="currentColor" fill="none" strokeWidth="1.5">
          <rect x="3" y="4" width="18" height="16" rx="3" />
          <circle cx="9" cy="9" r="1.5" />
          <path d="M4 18l5-5 3 3 4-5 5 6" />
        </svg>
      </span>
    );
  }
  return (
    <img key={src} crossOrigin="anonymous" referrerPolicy="no-referrer" src={src} alt={alt}
      className={className} loading={loading} onLoad={onLoad} onError={() => {
        setFailed(src);
        onError?.();
      }} />
  );
}
