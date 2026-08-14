"use client";

import { X } from "lucide-react";
import { Button } from "~/components/ui/button";
import { UploadZone } from "~/components/upload-zone";
import { useDialogA11y } from "~/lib/use-dialog-a11y";

export function UploadDialog({
  open,
  uploading,
  uploadCount = 0,
  onClose,
  onUpload,
}: {
  open: boolean;
  uploading: boolean;
  uploadCount?: number;
  onClose: () => void;
  onUpload: (files: FileList | null) => void;
}) {
  const dialogRef = useDialogA11y(open, onClose);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50">
      <button
        type="button"
        aria-label="Close upload"
        className="bg-background/70 absolute inset-0 backdrop-blur-sm"
        onClick={onClose}
      />
      <div
        className="fixed inset-0 flex items-center justify-center p-6"
        role="dialog"
        aria-modal="true"
        aria-labelledby="upload-dialog-title"
        aria-busy={uploading}
      >
        <div
          ref={dialogRef}
          className="bg-card relative w-full max-w-lg rounded-2xl border p-6 shadow-2xl"
        >
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="absolute top-4 right-4"
            onClick={onClose}
            aria-label="Close"
          >
            <X />
          </Button>
          <div className="mb-6 space-y-1 pr-8">
            <h2
              id="upload-dialog-title"
              className="font-heading text-lg font-semibold"
            >
              Upload videos
            </h2>
            <p className="text-muted-foreground text-sm">
              MP4 files only. We'll analyze and match the same creative,
              including same-ratio cuts.
            </p>
          </div>
          <UploadZone
            uploading={uploading}
            uploadCount={uploadCount}
            onUpload={onUpload}
          />
        </div>
      </div>
    </div>
  );
}
