"use client";

import type { ViewMode } from "~/lib/videos";

import { cn } from "@framekin/ui";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertCircle, Layers, Library, Loader2, Upload } from "lucide-react";
import { useEffect, useState } from "react";
import { ActivityStatus } from "~/components/activity-status";
import { AppHeader } from "~/components/app-header";
import { GroupCard } from "~/components/group-card";
import { GroupDetailPanel } from "~/components/group-detail-panel";
import { LibrarySection } from "~/components/library-section";
import { Button } from "~/components/ui/button";
import { UploadDialog } from "~/components/upload-dialog";
import { VideoPlayerModal } from "~/components/video-player-modal";
import { VideoTile } from "~/components/video-tile";
import {
  deleteVideo,
  fetchGroups,
  fetchVideos,
  groupsQueryKey,
  matchQueryKeyPrefix,
  uploadVideos,
  videosQueryKey,
} from "~/lib/api";
import {
  hasActiveWork,
  partitionVideos,
  queueEmptyCopy,
  summarizeWork,
  toGroupVideo,
} from "~/lib/videos";

export default function Home() {
  const queryClient = useQueryClient();

  const [view, setView] = useState<ViewMode>("groups");
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [showUpload, setShowUpload] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadFileCount, setUploadFileCount] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [playingVideo, setPlayingVideo] = useState<{
    id: string;
    filename: string;
  } | null>(null);

  const groupsQuery = useQuery({
    queryKey: groupsQueryKey,
    queryFn: fetchGroups,
    placeholderData: (previous) => previous,
    refetchInterval: (query) => {
      if (uploading) return 2000;
      if (query.state.error) return 5000;
      const data = query.state.data;
      if (!data) return false;
      return hasActiveWork(data) ? 2000 : false;
    },
  });

  const videosQuery = useQuery({
    queryKey: videosQueryKey,
    queryFn: () => fetchVideos(),
    placeholderData: (previous) => previous,
    refetchInterval: (query) => {
      if (uploading) return 2000;
      if (query.state.error) return 5000;
      const data = query.state.data;
      if (!data) return false;
      const analyzing = data.some((v) => v.status === "processing");
      return analyzing || groupsQuery.data?.matching_in_progress ? 2000 : false;
    },
  });

  const payload = groupsQuery.data ?? null;
  const matchingInProgress = payload?.matching_in_progress ?? false;
  const work = payload ? summarizeWork(payload) : null;
  const allVideos = (videosQuery.data ?? []).map(toGroupVideo);
  const { processing: processingVideos, excluded: excludedVideos } =
    partitionVideos(allVideos);

  const deleteMutation = useMutation({
    mutationFn: deleteVideo,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: groupsQueryKey }),
        queryClient.invalidateQueries({ queryKey: videosQueryKey }),
        queryClient.invalidateQueries({ queryKey: matchQueryKeyPrefix }),
      ]);
    },
    onError: (err) => {
      setError(err.message);
    },
  });

  const deletingVideoId = deleteMutation.isPending
    ? deleteMutation.variables
    : null;

  useEffect(() => {
    if (groupsQuery.error) {
      setError(groupsQuery.error.message);
    } else if (videosQuery.error) {
      setError(videosQuery.error.message);
    }
  }, [groupsQuery.error, videosQuery.error]);

  useEffect(() => {
    if (!selectedGroupId || !payload) return;
    const exists = payload.groups.some((g) => g.group_id === selectedGroupId);
    if (!exists) {
      setSelectedGroupId(null);
    }
  }, [payload, selectedGroupId]);

  async function invalidateLibraryQueries() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: groupsQueryKey }),
      queryClient.invalidateQueries({ queryKey: videosQueryKey }),
      queryClient.invalidateQueries({ queryKey: matchQueryKeyPrefix }),
    ]);
  }

  async function handleUpload(files: FileList | null) {
    if (!files || files.length === 0) return;

    const fileCount = files.length;
    setUploading(true);
    setUploadFileCount(fileCount);
    setError(null);
    setView("queue");
    setShowUpload(false);

    try {
      await uploadVideos(files);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Upload failed");
    } finally {
      await invalidateLibraryQueries();
      setUploading(false);
      setUploadFileCount(0);
    }
  }

  function handleDelete(videoId: string) {
    if (!window.confirm("Delete this video? This cannot be undone.")) {
      return;
    }
    setError(null);
    deleteMutation.mutate(videoId);
  }

  function handlePlay(videoId: string, filename: string) {
    setPlayingVideo({ id: videoId, filename });
  }

  function handleRetryQueries() {
    setError(null);
    void groupsQuery.refetch();
    void videosQuery.refetch();
  }

  const selectedGroup =
    payload?.groups.find((g) => g.group_id === selectedGroupId) ?? null;
  const matchedGroupCount =
    payload?.groups.filter((g) => g.members.length > 1).length ?? 0;

  const stats = {
    groups: payload?.groups.length ?? 0,
    matched: matchedGroupCount,
    videos: allVideos.length,
    queue: processingVideos.length,
    excluded: excludedVideos.length,
    matching: matchingInProgress,
    uploading,
  };

  const queueEmpty = queueEmptyCopy({
    uploading,
    matchingInProgress,
    excludedCount: excludedVideos.length,
  });

  const loading = groupsQuery.isLoading || videosQuery.isLoading;
  const queryFailed =
    !loading &&
    ((groupsQuery.isError && !groupsQuery.data) ||
      (videosQuery.isError && !videosQuery.data));

  const views = {
    groups: (
      <LibrarySection
        icon={Layers}
        title="Creative groups"
        description="Same creative grouped together, including same-ratio cuts and cross-aspect variants. Click a group to inspect members and near-misses."
        action={
          payload && payload.groups.length > 0 ? (
            <p className="text-muted-foreground text-sm">
              {matchedGroupCount} matched · {payload.groups.length} total
            </p>
          ) : null
        }
        showEmpty={!payload || payload.groups.length === 0}
        empty={{
          title: "No groups yet",
          description:
            "Upload MP4s to cluster the same creative across 9:16, 1:1, 4:5, and 16:9.",
        }}
        className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3"
      >
        {payload?.groups.map((group) => (
          <GroupCard
            key={group.group_id}
            group={group}
            matchingInProgress={matchingInProgress}
            selected={selectedGroupId === group.group_id}
            onClick={() => setSelectedGroupId(group.group_id)}
            onPlay={handlePlay}
          />
        ))}
      </LibrarySection>
    ),
    library: (
      <LibrarySection
        icon={Library}
        title="Video library"
        description="Every uploaded video from GET /videos."
        showEmpty={allVideos.length === 0}
        empty={{
          title: "Library is empty",
          description:
            "Upload MP4 files to start building your creative library.",
        }}
        className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
      >
        {allVideos.map((video) => (
          <VideoTile
            key={video.video_id}
            video={video}
            matchingInProgress={matchingInProgress}
            isPending={deletingVideoId === video.video_id}
            onDelete={handleDelete}
            onPlay={handlePlay}
          />
        ))}
      </LibrarySection>
    ),
    queue: (
      <div className="space-y-10">
        <LibrarySection
          icon={Upload}
          title="Processing queue"
          description="Videos being probed and fingerprinted. After analysis they move to Groups while matching runs."
          showEmpty={processingVideos.length === 0}
          empty={queueEmpty}
          className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
        >
          {processingVideos.map((video) => (
            <VideoTile
              key={video.video_id}
              video={video}
              isPending={deletingVideoId === video.video_id}
              onDelete={handleDelete}
            />
          ))}
        </LibrarySection>

        <LibrarySection
          icon={Library}
          title="Excluded from matching"
          description="Non-canonical aspect ratios (not 9:16, 1:1, 4:5, or 16:9) and failed uploads. These are finished — they never enter creative groups."
          showEmpty={excludedVideos.length === 0}
          empty={{
            title: "No excluded videos",
            description:
              "Ultrawide and other non-canonical uploads will land here.",
          }}
          className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
        >
          {excludedVideos.map((video) => (
            <VideoTile
              key={video.video_id}
              video={video}
              isPending={deletingVideoId === video.video_id}
              onDelete={handleDelete}
            />
          ))}
        </LibrarySection>
      </div>
    ),
  };

  return (
    <div className="bg-background min-h-full">
      <AppHeader
        view={view}
        onViewChange={setView}
        onUploadClick={() => setShowUpload(true)}
        stats={stats}
      />

      <main
        className={cn(
          "mx-auto max-w-7xl px-6 py-8 transition-[padding]",
          selectedGroup && "lg:pr-[28rem]",
        )}
      >
        <ActivityStatus
          uploading={uploading}
          uploadCount={uploadFileCount}
          work={work}
          error={error}
          onDismissError={() => setError(null)}
        />

        <div
          className={cn((work || uploading || error) && "mt-6", "space-y-8")}
        >
          {loading ? (
            <div className="text-muted-foreground flex items-center justify-center gap-2 py-24">
              <Loader2 className="size-5 animate-spin" />
              Loading your library…
            </div>
          ) : null}

          {queryFailed ? (
            <div className="border-border bg-muted/20 flex flex-col items-center justify-center gap-4 rounded-2xl border border-dashed px-6 py-20 text-center">
              <div className="bg-muted flex size-14 items-center justify-center rounded-full">
                <AlertCircle className="text-destructive size-7" />
              </div>
              <div className="max-w-sm space-y-1">
                <p className="font-medium">Couldn’t load your library</p>
                <p className="text-muted-foreground text-sm">
                  {groupsQuery.error?.message ??
                    videosQuery.error?.message ??
                    "Something went wrong. Try again."}
                </p>
              </div>
              <Button
                type="button"
                variant="outline"
                onClick={handleRetryQueries}
              >
                Retry
              </Button>
            </div>
          ) : null}

          {!loading && !queryFailed ? views[view] : null}
        </div>

        {payload ? (
          <p className="text-muted-foreground mt-12 text-center text-xs">
            Fingerprint {payload.fingerprint_version}
          </p>
        ) : null}
      </main>

      {selectedGroup ? (
        <GroupDetailPanel
          group={selectedGroup}
          deletingVideoId={deletingVideoId}
          onClose={() => setSelectedGroupId(null)}
          onDelete={handleDelete}
          onPlay={handlePlay}
        />
      ) : null}

      <VideoPlayerModal
        key={playingVideo?.id ?? "closed"}
        videoId={playingVideo?.id ?? null}
        filename={playingVideo?.filename}
        onClose={() => setPlayingVideo(null)}
      />

      <UploadDialog
        open={showUpload}
        uploading={uploading}
        uploadCount={uploadFileCount}
        onClose={() => setShowUpload(false)}
        onUpload={handleUpload}
      />
    </div>
  );
}
