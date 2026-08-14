"use client";

import type { VideoItem } from "~/lib/videos";

import { Loader2, Trash2 } from "lucide-react";
import { StatusBadge } from "~/components/status-badge";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { VideoHeroPreview } from "~/components/video-hero-preview";
import { VideoPreview } from "~/components/video-preview";
import { cn } from "~/lib/utils";
import {
  formatVideoDimensions,
  ratioBucketLabel,
  readyThumbnailUrl,
  videoShowsMatching,
} from "~/lib/videos";

type VideoTileProps = {
  video: VideoItem;
  matchingInProgress?: boolean;
  isPending?: boolean;
  onDelete?: (videoId: string) => void;
  onPlay?: (videoId: string, filename: string) => void;
  onClick?: () => void;
  selected?: boolean;
  compact?: boolean;
};

export function VideoTile({
  video,
  matchingInProgress = false,
  isPending = false,
  onDelete,
  onPlay,
  onClick,
  selected,
  compact,
}: VideoTileProps) {
  const isAnalyzing = video.status === "processing";
  const matching = videoShowsMatching(video, matchingInProgress);
  const canPlay = video.status === "ready" && Boolean(onPlay) && !matching;

  return (
    <div
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
      onClick={onClick}
      onKeyDown={
        onClick
          ? (event) => {
              if (event.key === "Enter" || event.key === " ") {
                event.preventDefault();
                onClick();
              }
            }
          : undefined
      }
      className={cn(
        "group bg-card relative flex w-full flex-col overflow-hidden rounded-xl border text-left shadow-sm transition-all",
        onClick && "hover:border-primary/40 cursor-pointer hover:shadow-md",
        selected && "border-primary ring-primary/20 ring-2",
      )}
    >
      <VideoHeroPreview
        preview={
          <VideoPreview
            videoId={video.video_id}
            bucket={video.ratio_bucket}
            filename={video.filename}
            imageUrl={readyThumbnailUrl(video)}
            size="fill"
            showLabel={false}
            playable={canPlay}
            processing={isAnalyzing}
            onPlay={
              canPlay
                ? () => onPlay?.(video.video_id, video.filename)
                : undefined
            }
            className="size-full"
          />
        }
        overlay={
          onDelete ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className={cn(
                "bg-background/80 hover:text-destructive absolute top-2 right-2 z-10 backdrop-blur-sm transition-opacity focus-visible:opacity-100",
                isPending ? "opacity-100" : "opacity-0 group-hover:opacity-100",
              )}
              disabled={isPending}
              onClick={(event) => {
                event.stopPropagation();
                onDelete(video.video_id);
              }}
              aria-label={`Delete ${video.filename}`}
            >
              {isPending ? <Loader2 className="animate-spin" /> : <Trash2 />}
            </Button>
          ) : null
        }
      />

      <div className={cn("space-y-2 p-3", compact && "p-2.5")}>
        <p className="truncate text-sm font-medium" title={video.filename}>
          {video.filename}
        </p>
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusBadge status={video.status} matching={matching} />
          <Badge variant="secondary">{ratioBucketLabel(video)}</Badge>
        </div>
        {!compact ? (
          <p className="text-muted-foreground text-xs">
            {formatVideoDimensions(video)}
          </p>
        ) : null}
        {video.status === "failed" && video.error ? (
          <p className="text-destructive text-xs" title={video.error}>
            {video.error}
          </p>
        ) : null}
      </div>
    </div>
  );
}
