"use client";

import { AlertCircle, Loader2, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "~/components/ui/button";
import { videoPlaybackUrl } from "~/lib/urls";
import { useDialogA11y } from "~/lib/use-dialog-a11y";

type VideoPlayerModalProps = {
  videoId: string | null;
  filename?: string;
  onClose: () => void;
};

export function VideoPlayerModal({
  videoId,
  filename,
  onClose,
}: VideoPlayerModalProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const open = Boolean(videoId);
  const dialogRef = useDialogA11y(open, onClose);

  useEffect(() => {
    if (!videoId) {
      return undefined;
    }

    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    return () => {
      document.body.style.overflow = prev;
    };
  }, [videoId]);

  if (!videoId) return null;

  const playbackUrl = videoPlaybackUrl(videoId);

  return (
    <div
      className="bg-background/80 fixed inset-0 z-[60] flex items-center justify-center p-4 backdrop-blur-sm sm:p-8"
      role="presentation"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        className="bg-card relative w-full max-w-4xl overflow-hidden rounded-2xl border shadow-2xl"
        role="dialog"
        aria-modal="true"
        aria-label={filename ?? "Video playback"}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b px-4 py-3">
          <p className="truncate text-sm font-medium">
            {filename ?? "Video playback"}
          </p>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            onClick={onClose}
            aria-label="Close"
          >
            <X />
          </Button>
        </div>

        <div className="relative flex aspect-video items-center justify-center bg-black">
          {loading && !error ? (
            <Loader2 className="text-muted-foreground absolute size-8 animate-spin" />
          ) : null}
          {error ? (
            <div className="text-muted-foreground flex flex-col items-center gap-2 px-6 text-center text-sm">
              <AlertCircle className="text-destructive size-6" />
              <p>{error}</p>
            </div>
          ) : (
            <video
              key={videoId}
              src={playbackUrl}
              controls
              autoPlay
              playsInline
              className="max-h-[70vh] w-full"
              onLoadedData={() => setLoading(false)}
              onError={() => {
                setLoading(false);
                setError("Playback failed. The video may still be processing.");
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}
