import type { VideoRow } from "../db/video-row";

import { bandKeysFromSamples } from "../fingerprint/bands";

export function collectBandKeysFromVideos(
  videos: Iterable<VideoRow>,
  onlyIds?: ReadonlySet<string>,
): string[] {
  const keys = new Set<string>();
  for (const video of videos) {
    if (onlyIds && !onlyIds.has(video.id)) {
      continue;
    }
    if (!video.fingerprint) {
      continue;
    }
    for (const key of bandKeysFromSamples(video.fingerprint)) {
      keys.add(key);
    }
  }
  return [...keys];
}
