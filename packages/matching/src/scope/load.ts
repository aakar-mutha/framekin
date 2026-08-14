import type { MatchEdge } from "../groups";
import type { BandHit, ComputeMatchesOptions, MatchScope } from "../run/types";

import { collectBandKeysFromVideos } from "../candidates/band-keys";
import {
  expandConnectedMatchGraph,
  getReadyVideosByIds,
  getReadyVideosForMatching,
  listMatchBandHits,
  listMatchedEdges,
} from "../db/matches";
import { log } from "../logging";

function isIngestScope(options: ComputeMatchesOptions): boolean {
  return (
    !options.full && Boolean(options.videoIds && options.videoIds.length > 0)
  );
}

export async function loadMatchScope(
  options: ComputeMatchesOptions,
): Promise<MatchScope> {
  if (!isIngestScope(options)) {
    return {
      videos: await getReadyVideosForMatching(),
      isFullLibrary: true,
      seedIds: [],
      bandHits: null,
      matchedEdges: null,
    };
  }

  const seedVideoIds = options.videoIds;
  if (!seedVideoIds || seedVideoIds.length === 0) {
    return {
      videos: [],
      isFullLibrary: false,
      seedIds: [],
      bandHits: [],
      matchedEdges: [],
    };
  }

  const seeds = await getReadyVideosByIds(seedVideoIds);
  const seedIds = seeds.map((video) => video.id);
  if (seedIds.length === 0) {
    return {
      videos: [],
      isFullLibrary: false,
      seedIds: [],
      bandHits: [],
      matchedEdges: [],
    };
  }

  const seedKeys = collectBandKeysFromVideos(seeds);
  const bandHits: BandHit[] =
    seedKeys.length > 0 ? await listMatchBandHits(seedKeys) : [];

  const scopeIds = new Set(seedIds);
  for (const hit of bandHits) {
    scopeIds.add(hit.videoId);
  }

  const { videoIds, matchedEdges } = await expandConnectedMatchGraph([
    ...scopeIds,
  ]);
  const videos = await getReadyVideosByIds(videoIds);

  log("match", "scoped library load", {
    seeds: seedIds.length,
    bandHits: bandHits.length,
    scopeBeforeExpansion: scopeIds.size,
    scopeAfterExpansion: videoIds.length,
    loaded: videos.length,
    matchedEdges: matchedEdges.length,
  });

  return {
    videos,
    isFullLibrary: false,
    seedIds,
    bandHits,
    matchedEdges,
  };
}

export async function loadMatchedEdgesForScope(
  scope: MatchScope,
  dense: boolean,
): Promise<MatchEdge[]> {
  if (dense) {
    return [];
  }
  if (scope.matchedEdges) {
    return scope.matchedEdges;
  }
  return listMatchedEdges({ matchedOnly: true });
}
