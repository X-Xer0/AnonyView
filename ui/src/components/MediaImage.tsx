import { useEffect, useState, type CSSProperties } from "react";

interface Props {
  /** Already-proxied URL (see mediaUrl) or "" for none. */
  src: string;
  alt: string;
  className?: string;
  style?: CSSProperties;
  loading?: "lazy" | "eager";
  onLoad?: () => void;
}

/**
 * Image that never renders src="" (which browsers resolve to the page URL) and degrades to a
 * labelled placeholder when the CDN/proxy fails, instead of a broken-image glyph.
 */
export function MediaImage({ src, alt, className, style, loading, onLoad }: Props) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [src]);
  if (src.length === 0 || failed) {
    return alt.length > 0 ? (
      <span className={`media-placeholder${className !== undefined ? ` ${className}` : ""}`} style={style} role="img" aria-label={alt} />
    ) : (
      <span className={`media-placeholder${className !== undefined ? ` ${className}` : ""}`} style={style} aria-hidden="true" />
    );
  }
  return <img src={src} alt={alt} className={className} style={style} loading={loading} onError={() => setFailed(true)} onLoad={onLoad} />;
}
