"use client";

import type { RatioBucket } from "~/lib/matching-types";

import { Loader2, Play } from "lucide-react";
import { AspectRatioFrame } from "~/components/aspect-ratio-frame";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

type VideoPreviewProps = {
  videoId: string;
  bucket: RatioBucket;
  filename: string;
  imageUrl?: string | null;
  size?: "sm" | "md" | "lg" | "fill";
  className?: string;
  showLabel?: boolean;
  playable?: boolean;
  processing?: boolean;
  onPlay?: () => void;
};

export function VideoPreview({
  videoId,
  bucket,
  filename,
  imageUrl,
  size = "lg",
  className,
  showLabel = true,
  playable = true,
  processing = false,
  onPlay,
}: VideoPreviewProps) {
  const canPlay = playable && Boolean(onPlay) && !processing;

  return (
    <div
      className={cn(
        "group/preview relative",
        size === "fill" && "size-full",
        className,
      )}
    >
      <AspectRatioFrame
        bucket={bucket}
        filename={filename}
        imageUrl={imageUrl}
        size={size}
        showLabel={showLabel}
        className={size === "fill" ? "size-full max-w-none" : undefined}
      />

      {processing ? (
        <div className="bg-background/70 absolute inset-0 flex flex-col items-center justify-center gap-1 rounded-md backdrop-blur-[2px]">
          <Loader2 className="size-5 animate-spin text-amber-600 dark:text-amber-400" />
          {size !== "sm" ? (
            <span className="text-foreground/80 text-[10px] font-medium">
              Analyzing
            </span>
          ) : null}
        </div>
      ) : null}

      {canPlay ? (
        <Button
          type="button"
          variant="secondary"
          size="icon"
          className="bg-background/90 absolute inset-0 m-auto size-10 rounded-full opacity-0 shadow-md backdrop-blur-sm transition-opacity group-hover/preview:opacity-100 focus-visible:opacity-100"
          onClick={(event) => {
            event.stopPropagation();
            onPlay?.();
          }}
          aria-label={`Play ${filename}`}
          data-video-id={videoId}
        >
          <Play className="size-4 fill-current" />
        </Button>
      ) : null}
    </div>
  );
}
