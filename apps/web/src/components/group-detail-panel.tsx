"use client";

import type { CreativeGroup } from "~/lib/matching-types";

import { useQuery } from "@tanstack/react-query";
import { Trash2, X } from "lucide-react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Separator } from "~/components/ui/separator";
import { VideoPreview } from "~/components/video-preview";
import { fetchMatches, matchesQueryKey } from "~/lib/api";
import { useDialogA11y } from "~/lib/use-dialog-a11y";
import { cn } from "~/lib/utils";
import {
  formatPct,
  groupSubtitle,
  groupTitle,
  readyThumbnailUrl,
} from "~/lib/videos";

type GroupDetailPanelProps = {
  group: CreativeGroup | null;
  deletingVideoId?: string | null;
  onClose: () => void;
  onDelete: (videoId: string) => void;
  onPlay: (videoId: string, filename: string) => void;
};

export function GroupDetailPanel({
  group,
  deletingVideoId = null,
  onClose,
  onDelete,
  onPlay,
}: GroupDetailPanelProps) {
  const seedId = group?.members[0]?.video_id ?? null;
  const panelRef = useDialogA11y(Boolean(group), onClose);
  const matchesQuery = useQuery({
    queryKey: seedId ? matchesQueryKey(seedId) : ["match", "none"],
    queryFn: () => {
      if (!seedId) {
        return Promise.resolve([]);
      }
      return fetchMatches(seedId);
    },
    enabled: Boolean(seedId),
  });
  const demoMatches = matchesQuery.data ?? [];

  if (!group) return null;

  return (
    <>
      <button
        type="button"
        aria-label="Close group details"
        className="bg-background/60 fixed inset-0 z-40 backdrop-blur-sm lg:hidden"
        onClick={onClose}
      />

      <aside
        className={cn(
          "bg-background fixed inset-y-0 right-0 z-50 flex h-dvh w-full max-w-md flex-col overflow-hidden border-l shadow-2xl",
          "animate-in slide-in-from-right duration-200",
        )}
      >
        <div ref={panelRef} className="flex h-full flex-col overflow-hidden">
          <header className="shrink-0 border-b px-5 py-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <h2 className="font-heading truncate text-lg font-semibold">
                  {groupTitle(group)}
                </h2>
                <p className="text-muted-foreground text-sm">
                  {groupSubtitle(group)}
                </p>
              </div>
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
          </header>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            <div className="space-y-6 p-5">
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                    Matched variants
                  </h3>
                  {group.group_confidence !== null ? (
                    <Badge variant="outline">
                      {formatPct(group.group_confidence)} confidence
                    </Badge>
                  ) : null}
                </div>

                <div className="space-y-4">
                  {group.members.map((member) => (
                    <div
                      key={member.video_id}
                      className="bg-card overflow-hidden rounded-xl border"
                    >
                      <div className="bg-muted/30 relative aspect-video">
                        <VideoPreview
                          videoId={member.video_id}
                          bucket={member.ratio_bucket}
                          filename={member.filename}
                          imageUrl={readyThumbnailUrl(member)}
                          size="fill"
                          showLabel={false}
                          playable={member.status === "ready"}
                          onPlay={() =>
                            onPlay(member.video_id, member.filename)
                          }
                          className="size-full"
                        />
                      </div>

                      <div className="flex gap-3 p-3">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap gap-1.5">
                            <Badge variant="secondary">
                              {member.ratio_bucket}
                            </Badge>
                            {member.confidence !== null ? (
                              <Badge variant="outline">
                                {formatPct(member.confidence)}
                              </Badge>
                            ) : null}
                          </div>
                          <p
                            className="truncate text-sm font-medium"
                            title={member.filename}
                          >
                            {member.filename}
                          </p>
                          <p className="text-muted-foreground text-xs">
                            {member.width}×{member.height} ·{" "}
                            {member.aspect_ratio}
                          </p>
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          className="text-muted-foreground hover:text-destructive shrink-0 self-start"
                          disabled={deletingVideoId === member.video_id}
                          onClick={() => onDelete(member.video_id)}
                          aria-label={`Delete ${member.filename}`}
                        >
                          <Trash2 />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              <Separator />

              <section className="space-y-3">
                <h3 className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                  Demo /match
                  {seedId ? ` · ${group.members[0]?.filename ?? seedId}` : ""}
                </h3>

                {matchesQuery.isLoading ? (
                  <div className="bg-muted/20 text-muted-foreground rounded-xl border border-dashed px-4 py-8 text-center text-sm">
                    Loading matches…
                  </div>
                ) : null}

                {matchesQuery.error ? (
                  <div className="bg-muted/20 text-destructive rounded-xl border border-dashed px-4 py-8 text-center text-sm">
                    {matchesQuery.error.message}
                  </div>
                ) : null}

                {!matchesQuery.isLoading &&
                !matchesQuery.error &&
                demoMatches.length === 0 ? (
                  <div className="bg-muted/20 text-muted-foreground rounded-xl border border-dashed px-4 py-8 text-center text-sm">
                    No matches from GET /match
                  </div>
                ) : null}

                {demoMatches.length > 0 ? (
                  <div className="space-y-3">
                    {demoMatches.map((item) => (
                      <div
                        key={item.video_id}
                        className="bg-muted/10 flex items-center justify-between gap-3 rounded-xl border p-3"
                      >
                        <div className="min-w-0 space-y-1">
                          <p
                            className="truncate text-sm font-medium"
                            title={item.filename}
                          >
                            {item.filename}
                          </p>
                          <p className="text-muted-foreground truncate text-xs">
                            {item.video_id}
                          </p>
                        </div>
                        <Badge variant="outline">
                          {formatPct(item.confidence)}
                        </Badge>
                      </div>
                    ))}
                  </div>
                ) : null}
              </section>

              <Separator />

              <section className="space-y-3">
                <h3 className="text-muted-foreground text-xs font-medium tracking-wide uppercase">
                  Potentially similar
                </h3>

                {group.potentially_similar.length === 0 ? (
                  <div className="bg-muted/20 text-muted-foreground rounded-xl border border-dashed px-4 py-8 text-center text-sm">
                    No near-misses above the similar threshold
                  </div>
                ) : (
                  <div className="space-y-3">
                    {group.potentially_similar.map((item) => (
                      <div
                        key={`${item.video_id}-${item.related_video_id}`}
                        className="bg-muted/10 flex gap-3 rounded-xl border border-dashed p-3"
                      >
                        <VideoPreview
                          videoId={item.video_id}
                          bucket={item.ratio_bucket}
                          filename={item.filename}
                          imageUrl={readyThumbnailUrl(item)}
                          size="md"
                          playable={item.status === "ready"}
                          onPlay={() => onPlay(item.video_id, item.filename)}
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap gap-1.5">
                            <Badge variant="outline">{item.ratio_bucket}</Badge>
                            <Badge variant="secondary">
                              score {formatPct(item.visual_score)}
                            </Badge>
                          </div>
                          <p
                            className="truncate text-sm font-medium"
                            title={item.filename}
                          >
                            {item.filename}
                          </p>
                          <p className="text-muted-foreground truncate text-xs">
                            Near {item.related_filename} · gates did not pass
                          </p>
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          className="text-muted-foreground hover:text-destructive shrink-0 self-start"
                          disabled={deletingVideoId === item.video_id}
                          onClick={() => onDelete(item.video_id)}
                          aria-label={`Delete ${item.filename}`}
                        >
                          <Trash2 />
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}
