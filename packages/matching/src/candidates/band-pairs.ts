import type { VideoRow } from "../db/video-row";
import type {
  BandHit,
  CandidateMeta,
  ComputeMatchesOptions,
} from "../run/types";

import { listMatchBandHits } from "../db/matches";
import { orderPairIds } from "../ingest/ids";
import { log } from "../logging";
import { MAX_CANDIDATE_PAIRS, MAX_VIDEOS_PER_BAND } from "../run/types";
import { isEligiblePair } from "../score/pairs";
import { collectBandKeysFromVideos } from "./band-keys";

function toCandidateMeta(video: VideoRow): CandidateMeta {
  return {
    id: video.id,
    status: video.status,
    ratioBucket: video.ratioBucket,
  };
}

function buildVideosByBand(hits: BandHit[]): Map<string, Set<string>> {
  const videosByBand = new Map<string, Set<string>>();
  for (const hit of hits) {
    let set = videosByBand.get(hit.bandKey);
    if (!set) {
      set = new Set();
      videosByBand.set(hit.bandKey, set);
    }
    set.add(hit.videoId);
  }
  return videosByBand;
}

export type BandPairResolution = {
  pairs: Array<[CandidateMeta, CandidateMeta]>;
  bandKeys: number;
  skippedIneligibleSameBucket: number;
  truncatedHotBuckets: number;
  truncatedCandidatePairs: boolean;
  seedIds: string[];
};

export async function resolveBandCandidatePairs(
  videos: VideoRow[],
  options: ComputeMatchesOptions,
  preloadedBandHits: BandHit[] | null,
): Promise<BandPairResolution> {
  const byId = new Map(videos.map((v) => [v.id, v]));
  const isFullLibrary =
    Boolean(options.full) || !options.videoIds || options.videoIds.length === 0;

  const ingestVideoIds = options.videoIds ?? [];
  const seedIds = isFullLibrary
    ? videos.map((v) => v.id)
    : ingestVideoIds.filter((id) => byId.has(id));

  if (seedIds.length === 0) {
    return {
      pairs: [],
      bandKeys: 0,
      skippedIneligibleSameBucket: 0,
      truncatedHotBuckets: 0,
      truncatedCandidatePairs: false,
      seedIds,
    };
  }

  const seedKeySet = new Set(
    collectBandKeysFromVideos(videos, new Set(seedIds)),
  );
  const seedKeys = [...seedKeySet];
  if (seedKeys.length === 0) {
    log("match", "no band keys on seeds (missing fingerprints?)", {
      seedIds,
    });
    return {
      pairs: [],
      bandKeys: 0,
      skippedIneligibleSameBucket: 0,
      truncatedHotBuckets: 0,
      truncatedCandidatePairs: false,
      seedIds,
    };
  }

  const hits = preloadedBandHits ?? (await listMatchBandHits(seedKeys));
  const videosByBand = buildVideosByBand(hits);

  const pairKeys = new Set<string>();
  const pairs: Array<[CandidateMeta, CandidateMeta]> = [];
  let skippedIneligibleSameBucket = 0;
  let truncatedHotBuckets = 0;
  let truncatedCandidatePairs = false;

  const consider = (idA: string, idB: string) => {
    if (truncatedCandidatePairs) {
      return;
    }
    const videoA = byId.get(idA);
    const videoB = byId.get(idB);
    if (!videoA || !videoB) {
      return;
    }
    if (
      !isEligiblePair(
        { status: videoA.status, ratioBucket: videoA.ratioBucket },
        { status: videoB.status, ratioBucket: videoB.ratioBucket },
      )
    ) {
      if (
        videoA.ratioBucket &&
        videoB.ratioBucket &&
        videoA.ratioBucket === videoB.ratioBucket &&
        videoA.ratioBucket !== "Other"
      ) {
        skippedIneligibleSameBucket += 1;
      }
      return;
    }
    const [leftId, rightId] = orderPairIds(idA, idB);
    const key = `${leftId}:${rightId}`;
    if (pairKeys.has(key)) {
      return;
    }
    const leftVideo = byId.get(leftId);
    const rightVideo = byId.get(rightId);
    if (!leftVideo || !rightVideo) {
      return;
    }
    pairKeys.add(key);
    pairs.push([toCandidateMeta(leftVideo), toCandidateMeta(rightVideo)]);
    if (pairs.length >= MAX_CANDIDATE_PAIRS) {
      truncatedCandidatePairs = true;
    }
  };

  if (isFullLibrary) {
    for (const ids of videosByBand.values()) {
      if (truncatedCandidatePairs) {
        break;
      }
      let list = [...ids];
      if (list.length > MAX_VIDEOS_PER_BAND) {
        truncatedHotBuckets += 1;
        list = list.slice(0, MAX_VIDEOS_PER_BAND);
      }
      for (let i = 0; i < list.length; i++) {
        if (truncatedCandidatePairs) {
          break;
        }
        const idA = list[i];
        if (idA === undefined) {
          continue;
        }
        for (let j = i + 1; j < list.length; j++) {
          if (truncatedCandidatePairs) {
            break;
          }
          const idB = list[j];
          if (idB === undefined) {
            continue;
          }
          consider(idA, idB);
        }
      }
    }
  } else {
    const seedSet = new Set(seedIds);
    for (const ids of videosByBand.values()) {
      if (truncatedCandidatePairs) {
        break;
      }
      let list = [...ids];
      if (list.length > MAX_VIDEOS_PER_BAND) {
        truncatedHotBuckets += 1;
        const seeds = list.filter((id) => seedSet.has(id));
        const others = list.filter((id) => !seedSet.has(id));
        list = [
          ...seeds,
          ...others.slice(0, Math.max(0, MAX_VIDEOS_PER_BAND - seeds.length)),
        ];
      }
      const seedHits = list.filter((id) => seedSet.has(id));
      if (seedHits.length === 0) {
        continue;
      }
      for (const seedId of seedHits) {
        if (truncatedCandidatePairs) {
          break;
        }
        for (const otherId of list) {
          if (truncatedCandidatePairs) {
            break;
          }
          if (otherId === seedId) {
            continue;
          }
          consider(seedId, otherId);
        }
      }
    }
  }

  if (truncatedCandidatePairs) {
    log("match", "candidate pairs truncated at hard cap", {
      cap: MAX_CANDIDATE_PAIRS,
      pairs: pairs.length,
    });
  }

  return {
    pairs,
    bandKeys: seedKeys.length,
    skippedIneligibleSameBucket,
    truncatedHotBuckets,
    truncatedCandidatePairs,
    seedIds,
  };
}
