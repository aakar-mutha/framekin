"use client";

import type { WorkSummary } from "~/lib/videos";

import { AlertCircle, Loader2, X } from "lucide-react";
import { Button } from "~/components/ui/button";

type ActivityStatusProps = {
  uploading?: boolean;
  uploadCount?: number;
  work?: WorkSummary | null;
  error?: string | null;
  onDismissError?: () => void;
};

export function ActivityStatus({
  uploading = false,
  uploadCount = 0,
  work,
  error,
  onDismissError,
}: ActivityStatusProps) {
  const parts: string[] = [];

  if (uploading) {
    parts.push(
      uploadCount > 0
        ? `Uploading ${uploadCount} file${uploadCount === 1 ? "" : "s"}`
        : "Uploading",
    );
  }
  if (work && work.analyzing > 0) {
    parts.push(
      `Analyzing ${work.analyzing} video${work.analyzing === 1 ? "" : "s"}`,
    );
  }
  if (work?.matching) {
    parts.push("Matching across aspect ratios");
  }

  const message = parts.length > 0 ? parts.join(" · ") : null;

  return (
    <div className="space-y-3">
      {error ? (
        <div
          role="alert"
          className="border-destructive/30 bg-destructive/10 text-destructive flex items-start gap-3 rounded-lg border px-3 py-2.5 text-sm"
        >
          <AlertCircle className="mt-0.5 size-4 shrink-0" />
          <p className="min-w-0 flex-1">{error}</p>
          {onDismissError ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="text-destructive hover:text-destructive -mt-0.5 shrink-0"
              onClick={onDismissError}
              aria-label="Dismiss error"
            >
              <X />
            </Button>
          ) : null}
        </div>
      ) : null}

      {message ? (
        <div
          role="status"
          className="border-border bg-muted/30 text-muted-foreground flex items-center gap-2.5 rounded-lg border px-3 py-2 text-sm"
        >
          <Loader2 className="size-4 shrink-0 animate-spin" />
          <span>{message}</span>
        </div>
      ) : null}
    </div>
  );
}
