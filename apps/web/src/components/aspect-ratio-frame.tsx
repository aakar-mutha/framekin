"use client";

import type { CSSProperties } from "react";
import type { RatioBucket } from "~/lib/matching-types";

import { Film } from "lucide-react";
import { useEffect, useState } from "react";
import { cn } from "~/lib/utils";
import { ratioAccentClass, ratioAspectClass } from "~/lib/videos";

type AspectRatioFrameProps = {
  bucket: RatioBucket;
  filename?: string;
  imageUrl?: string | null;
  className?: string;
  style?: CSSProperties;
  size?: "sm" | "md" | "lg" | "fill";
  showLabel?: boolean;
};

const sizeClasses = {
  sm: "w-10",
  md: "w-16",
  lg: "w-full",
  fill: "size-full min-h-0",
} as const;

export function AspectRatioFrame({
  bucket,
  filename,
  imageUrl,
  className,
  style,
  size = "md",
  showLabel = true,
}: AspectRatioFrameProps) {
  const [imageFailed, setImageFailed] = useState(false);
  const fillParent = size === "fill";

  useEffect(() => {
    setImageFailed(false);
  }, [imageUrl]);

  const showImage = Boolean(imageUrl) && !imageFailed;

  return (
    <div
      className={cn(
        "ring-border/60 relative overflow-hidden rounded-md ring-1",
        fillParent ? sizeClasses.fill : cn("w-full", ratioAspectClass(bucket)),
        !fillParent && sizeClasses[size],
        !showImage && !fillParent && "bg-gradient-to-br",
        !showImage && !fillParent && ratioAccentClass(bucket),
        className,
      )}
      style={style}
      title={filename}
    >
      {showImage ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={imageUrl ?? undefined}
          alt={filename ? `Preview of ${filename}` : "Video preview"}
          className="block size-full object-cover"
          loading="lazy"
          decoding="async"
          onError={() => setImageFailed(true)}
        />
      ) : (
        <div className="flex size-full min-h-12 flex-col items-center justify-center gap-1 p-2">
          <Film className="text-foreground/40 size-4" />
          {showLabel ? (
            <span className="text-foreground/60 text-[10px] font-medium tracking-wide">
              {bucket}
            </span>
          ) : null}
        </div>
      )}

      {showImage && showLabel ? (
        <span className="bg-background/80 text-foreground/80 absolute bottom-1 left-1 rounded px-1 py-0.5 text-[9px] font-medium tracking-wide backdrop-blur-sm">
          {bucket}
        </span>
      ) : null}
    </div>
  );
}
