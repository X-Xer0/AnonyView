import type { ReactNode, SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement>;

function base(props: IconProps): IconProps {
  return {
    width: 24,
    height: 24,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.8,
    strokeLinecap: "round",
    strokeLinejoin: "round",
    "aria-hidden": true,
    ...props,
  };
}

function icon(children: ReactNode, extra?: (props: IconProps) => IconProps) {
  return function Icon(props: IconProps) {
    // Caller props may size/colour the icon; icon-intrinsic extras (fill/stroke identity)
    // win over caller fill/stroke, and geometry/accessibility attributes are always forced last.
    const merged: IconProps = {
      ...base(props),
      ...(extra ? extra(props) : {}),
      viewBox: "0 0 24 24",
      "aria-hidden": true,
    };
    return <svg {...merged}>{children}</svg>;
  };
}

export const HomeIcon = icon(
  <>
    <path d="M3 11.5 12 4l9 7.5" />
    <path d="M5.5 10v9.5h13V10" />
    <path d="M9.5 19.5v-5h5v5" />
  </>,
);

export const SearchIcon = icon(
  <>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.8-3.8" />
  </>,
);

export const ReelsIcon = icon(
  <>
    <rect x="3" y="4" width="18" height="16" rx="3" />
    <path d="M3 9h18M8 4l3 5M13.5 4l3 5" />
    <path d="m10.5 12.5 4 2.3-4 2.3z" fill="currentColor" stroke="none" />
  </>,
);

export const HistoryIcon = icon(
  <>
    <path d="M3.5 12a8.5 8.5 0 1 1 2.5 6" />
    <path d="M3.5 12H7M3.5 12l-.5-3.5" />
    <path d="M12 8v4.5l3 1.8" />
  </>,
);

export const UserIcon = icon(
  <>
    <circle cx="12" cy="8" r="4" />
    <path d="M4.5 20.5c1.2-3.2 4-4.8 7.5-4.8s6.3 1.6 7.5 4.8" />
  </>,
);

export const HeartIcon = icon(
  <path d="M12 20.5C6 16.5 3 13.3 3 9.6 3 7 5 5 7.5 5c1.8 0 3.5 1 4.5 2.6C13 6 14.7 5 16.5 5 19 5 21 7 21 9.6c0 3.7-3 6.9-9 10.9Z" />,
);

export const CommentIcon = icon(
  <path d="M21 12a8 8 0 0 1-8 8c-1.2 0-2.4-.2-3.4-.7L4 20l.8-4.1A8 8 0 1 1 21 12Z" />,
);

export const ShareIcon = icon(
  <>
    <path d="M21 3 10.5 13.5" />
    <path d="M21 3 14 21l-3.5-7.5L3 10z" />
  </>,
);

export const BookmarkIcon = icon(<path d="M6 3.5h12V20l-6-4.2-6 4.2z" />);

export const XIcon = icon(<path d="M5 5l14 14M19 5L5 19" />);

export const ChevronLeft = icon(<path d="m14.5 5-6.5 7 6.5 7" />);

export const ChevronRight = icon(<path d="m9.5 5 6.5 7-6.5 7" />);

export const GridIcon = icon(
  <>
    <rect x="3.5" y="3.5" width="17" height="17" rx="1" />
    <path d="M9.2 3.5v17M14.8 3.5v17M3.5 9.2h17M3.5 14.8h17" />
  </>,
);

export const TagIcon = icon(
  <>
    <circle cx="12" cy="12" r="8.5" />
    <circle cx="12" cy="12" r="3" />
  </>,
);

export const CarouselIcon = icon(
  <>
    <rect x="7" y="7" width="13" height="13" rx="2" />
    <path d="M4 17V5a1 1 0 0 1 1-1h12" />
  </>,
);

export const VerifiedIcon = icon(
  <>
    <path d="M12 1.8 14.3 4l3.1-.3 1 3 2.9 1.2-1.2 2.9 1.2 2.9-2.9 1.2-1 3-3.1-.3L12 20.2 9.7 18l-3.1.3-1-3-2.9-1.2L3.9 11 2.7 8.1 5.6 6.9l1-3L9.7 4z" />
    <path d="m8.6 12.2 2.2 2.2 4.6-4.8" stroke="#fff" strokeWidth={2.2} fill="none" />
  </>,
  (p) => ({ fill: "#0095f6", stroke: "none", width: p.width ?? 12, height: p.height ?? 12 }),
);

export const VolumeOnIcon = icon(
  <>
    <path d="M4 9.5v5h3.5L12 19V5L7.5 9.5H4Z" fill="currentColor" stroke="none" />
    <path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11" />
  </>,
);

export const VolumeOffIcon = icon(
  <>
    <path d="M4 9.5v5h3.5L12 19V5L7.5 9.5H4Z" fill="currentColor" stroke="none" />
    <path d="m16 9.5 5 5M21 9.5l-5 5" />
  </>,
);

export const ExpandIcon = icon(<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />);

export const LockIcon = icon(
  <>
    <rect x="5" y="10.5" width="14" height="9.5" rx="2" />
    <path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" />
    <circle cx="12" cy="15.2" r="1.3" fill="currentColor" stroke="none" />
  </>,
);
