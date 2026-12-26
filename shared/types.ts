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
  visibility: "public" | "private" | "unknown";
  storyStatus: "reported" | "absent" | "unknown";
  highlightsPartial: boolean;
  /** True whenever dependent media must stay hidden, including unknown visibility. */
  isPrivate: boolean;
  isVerified: boolean;
  hasStory: boolean;
  latestStory?: number | null;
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
  type: "image" | "video" | "poster" | "missing";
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
  partial: boolean;
  missingCount: number;
}

export interface PageDTO {
  items: MediaSummary[];
  endCursor: string | null;
  hasNextPage: boolean;
  continuation: "more" | "end" | "unknown" | "denied";
  rejected: number;
  partial: boolean;
}

export interface StoryItemDTO {
  type: "image" | "video" | "poster" | "missing";
  url: string;
  takenAt: number | null;
}

export interface Provenance {
  source: "live" | "cache" | "fixture";
  fetchedAt: number;
  stale: boolean;
}

export interface PostResponseDTO extends Provenance {
  post: MediaDetailDTO;
}

export type StoryContent =
  | { available: true; items: StoryItemDTO[]; partial: boolean }
  | { available: false; code: "empty" | "unsupported"; reason: string; partial: boolean };

export type StoryResultDTO = Provenance & StoryContent;

export interface RecentDTO {
  usernames: string[];
  enabled: boolean;
  revision: number;
}

export type FailureCode = "not_found" | "login_required" | "denied" | "owner_changed" |
  "rate_limited" | "network" | "timeout" | "temporary" | "unsupported" | "bad_response" |
  "aborted" | "invalid_input" | "server_error" | "forbidden";

export type TabName = "posts" | "reels" | "tagged";

export interface ProfileResponseDTO {
  profile: ProfileDTO;
  tab: TabName;
  page: PageDTO;
  profileMeta: Provenance;
  pageMeta: Provenance;
  source: "live" | "cache" | "fixture";
  stale: boolean;
}

export type ParsedInput =
  | { kind: "profile"; username: string }
  | { kind: "post"; code: string }
  | { kind: "reel"; code: string };
