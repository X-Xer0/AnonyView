package com.anonyview.app.domain

/** Wire meanings are checked against tests/fixtures/contract-v1.json. */
enum class Visibility { PUBLIC, PRIVATE, UNKNOWN }
enum class StoryStatus { REPORTED, ABSENT, UNKNOWN }
enum class Continuation { MORE, END, UNKNOWN }
enum class Availability { AVAILABLE, EMPTY, UNSUPPORTED, UNAVAILABLE }
enum class Source { NETWORK, CACHE, STALE, PREVIEW }
data class Provenance(val fetchedAt: Long, val source: Source) {
  val stale get() = source == Source.STALE
}
data class Owner(val username: String, val userId: String, val pageId: String)
data class HighlightDTO(val id: String, val title: String, val coverUrl: String)

data class ProfileDTO(
  val username: String,
  val fullName: String,
  val biography: String,
  val profilePicUrl: String,
  val followers: Long?,
  val following: Long?,
  val mediaCount: Long?,
  val visibility: Visibility,
  val isVerified: Boolean,
  val storyStatus: StoryStatus,
  val highlights: List<HighlightDTO>,
  val pageId: String,
  val userId: String,
  val highlightsPartial: Boolean = false,
  val latestStory: Long? = null,
) {
  val owner get() = Owner(username, userId, pageId)
  val isPrivate get() = visibility == Visibility.PRIVATE
  val hasStory get() = storyStatus == StoryStatus.REPORTED
}

enum class MediaKind { IMAGE, VIDEO, CAROUSEL, REEL }

data class MediaSummary(
  val code: String,
  val kind: MediaKind,
  val thumbnailUrl: String,
  val permalink: String,
  val takenAt: Long?,
  val likeCount: Long?,
  val commentCount: Long?,
  val carouselCount: Long?,
)

data class MediaItemDTO(
  val type: String,
  val url: String,
  val width: Int?,
  val height: Int?,
  val poster: String = "",
) {
  val playable get() = type == "image" || type == "video"
}

data class MediaDetailDTO(
  val code: String,
  val kind: MediaKind,
  val caption: String,
  val likeCount: Long?,
  val commentCount: Long?,
  val takenAt: Long?,
  val items: List<MediaItemDTO>,
  val partial: Boolean = false,
  val missing: Int = 0,
  val ownerId: String? = null,
)

data class PageDTO(
  val items: List<MediaSummary>,
  val endCursor: String?,
  val continuation: Continuation,
  val partial: Boolean,
  val rejected: Int = 0,
) {
  init {
    require((continuation == Continuation.MORE) == (endCursor != null))
    require(continuation != Continuation.UNKNOWN || partial)
  }
}

data class StoryItemDTO(
  val type: String,
  val url: String,
  val takenAt: Long?,
  val poster: String = "",
)
data class StoryCollection(
  val status: Availability,
  val items: List<StoryItemDTO> = emptyList(),
  val partial: Boolean = false,
)
enum class TabName { POSTS, REELS, TAGGED }

sealed interface ParsedInput {
  data class Profile(val username: String) : ParsedInput
  data class Post(val code: String) : ParsedInput
  data class Reel(val code: String) : ParsedInput
}
