"use client";

import type { CreativeGroup } from "~/lib/matching-types";

import { Layers, Loader2 } from "lucide-react";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { VideoHeroPreview } from "~/components/video-hero-preview";
import { VideoPreview } from "~/components/video-preview";
import { cn } from "~/lib/utils";
import {
  formatPct,
  groupShowsMatchingBadge,
  groupSubtitle,
  groupTitle,
  readyThumbnailUrl,
} from "~/lib/videos";

type GroupCardProps = {
  group: CreativeGroup;
  matchingInProgress?: boolean;
  selected?: boolean;
  onClick: () => void;
  onPlay?: (videoId: string, filename: string) => void;
};

export function GroupCard({
  group,
  matchingInProgress = false,
  selected,
  onClick,
  onPlay,
}: GroupCardProps) {
  const isMatched = group.members.length > 1;
  const isSoloMatching = groupShowsMatchingBadge(group, matchingInProgress);
  const previewMembers = group.members.slice(0, 4);
  const heroMember = previewMembers[0];

  return (
    <div
      className={cn(
        "group bg-card hover:border-primary/40 flex w-full flex-col overflow-hidden rounded-xl border text-left shadow-sm transition-all hover:shadow-md",
        selected && "border-primary ring-primary/20 ring-2",
      )}
    >
      <VideoHeroPreview
        preview={
          heroMember ? (
            <VideoPreview
              videoId={heroMember.video_id}
              bucket={heroMember.ratio_bucket}
              filename={heroMember.filename}
              imageUrl={readyThumbnailUrl(heroMember)}
              size="fill"
              showLabel={false}
              playable={heroMember.status === "ready"}
              onPlay={
                onPlay
                  ? () => onPlay(heroMember.video_id, heroMember.filename)
                  : undefined
              }
              className="size-full"
            />
          ) : null
        }
        overlay={
          isMatched ? (
            <Badge className="absolute top-3 right-3" variant="default">
              {formatPct(group.group_confidence ?? 0)}
            </Badge>
          ) : isSoloMatching ? (
            <Badge className="absolute top-3 right-3" variant="outline">
              <span className="inline-flex items-center gap-1">
                <Loader2 className="size-3 animate-spin" />
                matching
              </span>
            </Badge>
          ) : (
            <Badge className="absolute top-3 right-3" variant="outline">
              solo
            </Badge>
          )
        }
        footer={
          <div className="absolute inset-x-0 bottom-0 flex items-end justify-center gap-1 px-3 pb-3">
            {previewMembers.map((member, index) => (
              <div
                key={member.video_id}
                className={cn(
                  "shadow-md transition-transform group-hover:-translate-y-0.5",
                  index > 0 && "-ml-4",
                )}
                style={{ zIndex: index }}
              >
                <VideoPreview
                  videoId={member.video_id}
                  bucket={member.ratio_bucket}
                  filename={member.filename}
                  imageUrl={readyThumbnailUrl(member)}
                  size="sm"
                  showLabel={index === previewMembers.length - 1}
                  playable={false}
                />
              </div>
            ))}
          </div>
        }
      />

      <div className="space-y-3 border-t p-4">
        <div className="flex items-start gap-2">
          <Layers className="text-muted-foreground mt-0.5 size-4 shrink-0" />
          <div className="min-w-0 flex-1">
            <p className="truncate font-medium" title={groupTitle(group)}>
              {groupTitle(group)}
            </p>
            <p className="text-muted-foreground text-xs">
              {groupSubtitle(group)}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {group.buckets.map((bucket) => (
            <Badge key={bucket} variant="secondary">
              {bucket}
            </Badge>
          ))}
          {group.potentially_similar.length > 0 ? (
            <Badge variant="outline">
              +{group.potentially_similar.length} similar
            </Badge>
          ) : null}
        </div>

        <Button
          type="button"
          variant={selected ? "default" : "outline"}
          size="sm"
          className="w-full"
          aria-pressed={selected}
          onClick={onClick}
        >
          Open details
        </Button>
      </div>
    </div>
  );
}
