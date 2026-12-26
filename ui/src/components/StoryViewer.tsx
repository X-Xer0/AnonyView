import { useCallback, useState } from "react";
import type { HighlightDTO, ProfileDTO } from "../../../shared/types";
import { api, mediaUrl } from "../api";
import type { ApiError } from "../errors";
import { sourceLabel } from "../format";
import { Dialog } from "./Dialog";
import { Failure } from "./Feedback";
import { MediaImage } from "./MediaImage";
import { Player } from "./Player";
import { Position } from "./Position";
import { useResource } from "./useResource";

interface Props {
  profile: ProfileDTO;
  highlight: HighlightDTO | null;
  onClose: () => void;
  onInvalidOwner: (error: ApiError) => void;
}

export function StoryViewer({ profile, highlight, onClose, onInvalidOwner }: Props) {
  const load = useCallback((signal: AbortSignal, refresh: boolean) =>
    api.story(profile, highlight?.id ?? null, signal, refresh), [profile, highlight]);
  const { result, retry } = useResource(load, onInvalidOwner);
  const [muted, setMuted] = useState(true);
  const [position, setPosition] = useState(0);
  const story = result.phase === "ready" ? result.value : null;
  const items = story?.available ? story.items : [];
  const index = Math.max(0, Math.min(position, items.length - 1));
  const current = items[index];
  const move = (step: number) => {
    if (index + step >= 0 && index + step < items.length) setPosition(index + step);
  };

  return (
    <Dialog label={highlight ? "Highlight" : "Story"} onClose={onClose} onMove={move}>
      <div className="story-box">
        {current && story ? (
          <>
            <div className="story-head">
              <MediaImage src={mediaUrl(profile.profilePicUrl)} alt="" />
              <bdi>@{profile.username}</bdi>
              {highlight && <bdi>{highlight.title}</bdi>}
            </div>
            <Player key={index} item={current} muted={muted} onMute={setMuted}
              label={`Story by ${profile.username}`} retry={retry} advance={() => move(1)} />
            <Position noun="story item" index={index} total={items.length} move={move} />
            <p className="source-line">{story.partial && "Partial preview. "}{sourceLabel(story)}</p>
          </>
        ) : (
          <>
            {highlight?.coverUrl && !(result.phase === "failed" && result.error.denied) &&
              <MediaImage className="story-cover" src={mediaUrl(highlight.coverUrl)} alt="" />}
            <div className="story-unavailable">
              {result.phase === "loading" && <p role="status">Loading…</p>}
              {result.phase === "failed" && <Failure error={result.error} retry={retry} />}
              {story && !story.available && (
                <>
                  <p role="status">{story.code === "empty"
                    ? "There are no public items here right now." : "No playable format was available."}</p>
                  <p className="source-line">{sourceLabel(story)}</p>
                </>
              )}
              <button type="button" className="btn-secondary" onClick={onClose}>Back to profile</button>
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}
