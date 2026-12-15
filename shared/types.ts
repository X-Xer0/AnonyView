export interface HighlightDTO {
  id: string;
  title: string;
  coverUrl: string;
}

export interface ProfileDTO {
  username: string;
  fullName: string;
  biography: string;
  profilePicUrl: string;
  followers: number | null;
  following: number | null;
  mediaCount: number | null;
  isPrivate: boolean;
  isVerified: boolean;
  hasStory: boolean;
  highlights: HighlightDTO[];
  pageId: string;
  userId: string;
}

export type MediaKind = "image" | "video" | "carousel" | "reel";

export interface MediaSummary {
  code: string;
  kind: MediaKind;
  thumbnailUrl: string;
  permalink: string;
  /** Unix seconds (normalised from any millisecond-shaped source value). */
  takenAt: number | null;
  likeCount: number | null;
  commentCount: number | null;
  carouselCount: number | null;
}

export interface MediaItemDTO {
  type: "image" | "video";
  url: string;
  width: number | null;
  height: number | null;
}

export interface MediaDetailDTO {
  code: string;
  kind: MediaKind;
  caption: string;
  likeCount: number | null;
  commentCount: number | null;
  takenAt: number | null;
  items: MediaItemDTO[];
}

export interface PageDTO {
  items: MediaSummary[];
  endCursor: string | null;
  hasNextPage: boolean;
  partial: boolean;
}

export interface StoryItemDTO {
  type: "image" | "video";
  url: string;
  takenAt: number | null;
}

export type StoryResultDTO =
  | { available: true; items: StoryItemDTO[] }
  | { available: false; reason: string };

export type TabName = "posts" | "reels" | "tagged";

export interface ProfileResponseDTO {
  profile: ProfileDTO;
  tab: TabName;
  page: PageDTO;
  source: "live" | "cache" | "fixture";
  stale: boolean;
}

export type ParsedInput =
  | { kind: "profile"; username: string }
  | { kind: "post"; code: string }
  | { kind: "reel"; code: string };
