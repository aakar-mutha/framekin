"use client";

import type { DragEvent } from "react";

import { Loader2, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { cn } from "~/lib/utils";

type UploadZoneProps = {
  uploading: boolean;
  uploadCount?: number;
  onUpload: (files: FileList | null) => void;
  compact?: boolean;
};

export function UploadZone({
  uploading,
  uploadCount = 0,
  onUpload,
  compact,
}: UploadZoneProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  function handleDragOver(event: DragEvent) {
    event.preventDefault();
    event.stopPropagation();
    if (!uploading) {
      setDragging(true);
    }
  }

  function handleDragLeave(event: DragEvent) {
    event.preventDefault();
    event.stopPropagation();
    setDragging(false);
  }

  function handleDrop(event: DragEvent) {
    event.preventDefault();
    event.stopPropagation();
    setDragging(false);
    if (uploading) return;
    onUpload(event.dataTransfer.files);
  }

  return (
    <div className={cn(compact ? "w-full" : "w-full max-w-xl")}>
      <label
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={cn(
          "relative flex cursor-pointer flex-col items-center justify-center gap-3 overflow-hidden rounded-xl border border-dashed transition-colors",
          compact ? "px-4 py-6" : "px-6 py-12",
          uploading
            ? "pointer-events-none border-amber-500/40 bg-amber-500/5"
            : dragging
              ? "border-primary/50 bg-primary/5"
              : "border-border bg-muted/20 hover:border-primary/40 hover:bg-muted/40",
        )}
      >
        {uploading ? (
          <div
            className="absolute inset-x-0 top-0 h-1 animate-pulse bg-amber-500/20"
            role="progressbar"
            aria-label="Upload in progress"
          />
        ) : null}
        <div
          className={cn(
            "bg-background ring-border flex items-center justify-center rounded-full ring-1",
            compact ? "size-10" : "size-14",
            uploading && "ring-amber-500/30",
          )}
        >
          {uploading ? (
            <Loader2
              className={cn(
                "animate-spin text-amber-600 dark:text-amber-400",
                compact ? "size-4" : "size-6",
              )}
            />
          ) : (
            <Upload
              className={cn(
                "text-muted-foreground",
                compact ? "size-4" : "size-6",
              )}
            />
          )}
        </div>
        <div className="text-center">
          <p className={cn("font-medium", compact ? "text-sm" : "text-base")}>
            {uploading
              ? uploadCount > 0
                ? `Uploading ${uploadCount} file${uploadCount === 1 ? "" : "s"}…`
                : "Uploading…"
              : dragging
                ? "Drop files to upload"
                : "Drop MP4s or click to browse"}
          </p>
          <p className="text-muted-foreground mt-1 text-xs">
            {uploading ? "Please wait" : "Multiple files supported"}
          </p>
        </div>
        <input
          ref={fileInputRef}
          type="file"
          accept="video/mp4"
          multiple
          className="sr-only focus-visible:outline-none"
          disabled={uploading}
          onChange={(event) => onUpload(event.target.files)}
        />
      </label>
    </div>
  );
}
