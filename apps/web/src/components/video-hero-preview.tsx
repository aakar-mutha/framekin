"use client";

import type { ReactNode } from "react";

import { cn } from "~/lib/utils";

type VideoHeroPreviewProps = {
  preview: ReactNode;
  overlay?: ReactNode;
  footer?: ReactNode;
  className?: string;
};

export function VideoHeroPreview({
  preview,
  overlay,
  footer,
  className,
}: VideoHeroPreviewProps) {
  return (
    <div
      className={cn("bg-muted/20 relative min-h-44 overflow-hidden", className)}
    >
      <div className="absolute inset-0">{preview}</div>
      <div className="from-background/90 via-background/20 pointer-events-none absolute inset-0 bg-gradient-to-t to-transparent" />
      {overlay}
      {footer}
    </div>
  );
}
