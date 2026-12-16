package com.anonyview.app.domain

/** DTOs mirror shared/types.ts in the web project — keep the two in sync. */

data class HighlightDTO(val id: String, val title: String, val coverUrl: String)

data class ProfileDTO(
  val username: String,
  val fullName: String,
  val biography: String,
  val profilePicUrl: String,
  val followers: Long?,
  val following: Long?,
  val mediaCount: Long?,
  val isPrivate: Boolean,
  val isVerified: Boolean,
  val hasStory: Boolean,
  val highlights: List<HighlightDTO>,
  val pageId: String,
  val userId: String,
)

enum class MediaKind { IMAGE, VIDEO, CAROUSEL, REEL }

data class MediaSummary(
  val code: String,
  val kind: MediaKind,
  val thumbnailUrl: String,
  val permalink: String,
  /** Unix seconds. */
  val takenAt: Long?,
  val likeCount: Long?,
  val commentCount: Long?,
  val carouselCount: Long?,
)

data class MediaItemDTO(
  val type: String, // "image" | "video"
  val url: String,
  val width: Int?,
  val height: Int?,
)

data class MediaDetailDTO(
  val code: String,
  val kind: MediaKind,
  val caption: String,
  val likeCount: Long?,
  val commentCount: Long?,
  /** Unix seconds. */
  val takenAt: Long?,
  val items: List<MediaItemDTO>,
)

data class PageDTO(
  val items: List<MediaSummary>,
  val endCursor: String?,
  val hasNextPage: Boolean,
  val partial: Boolean,
)

data class StoryItemDTO(
  val type: String, // "image" | "video"
  val url: String,
  /** Unix seconds. */
  val takenAt: Long?,
)

sealed interface StoryResultDTO {
  data class Available(val items: List<StoryItemDTO>) : StoryResultDTO
  data class Unavailable(val reason: String) : StoryResultDTO
}

enum class TabName { POSTS, REELS, TAGGED }

sealed interface ParsedInput {
  data class Profile(val username: String) : ParsedInput
  data class Post(val code: String) : ParsedInput
  data class Reel(val code: String) : ParsedInput
}
