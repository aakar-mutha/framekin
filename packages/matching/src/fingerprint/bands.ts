/**
 * Hamming LSH bands over 256-bit (64 hex char) DCT hashes.
 *
 * Cross-aspect same-creative center hashes often agree only ~0.63–0.75, so
 * 32-bit (8 hex) exact slices almost never collide. We use 32 × 8-bit (2 hex)
 * bands instead — true pairs share many keys; unrelated also share some, but
 * center/middle/strip prefilter + align + SSIM reject those.
 *
 * Index center, middle-band, thirds, and vertical strips so off-center 16:9
 * subjects can still collide with tall crops before strip-aware scoring runs.
 */
export const MATCH_BAND_COUNT = 32;
export const MATCH_BAND_HEX_LEN = 2;

export function bandKeysFromDctHex(dctHex: string, prefix = ""): string[] {
  const padded = dctHex
    .toLowerCase()
    .padEnd(MATCH_BAND_COUNT * MATCH_BAND_HEX_LEN, "0")
    .slice(0, MATCH_BAND_COUNT * MATCH_BAND_HEX_LEN);

  const keys: string[] = [];
  for (let i = 0; i < MATCH_BAND_COUNT; i++) {
    const start = i * MATCH_BAND_HEX_LEN;
    keys.push(
      `${prefix}${i}:${padded.slice(start, start + MATCH_BAND_HEX_LEN)}`,
    );
  }
  return keys;
}

type BandSample = {
  informative?: boolean;
  centerCrop: { dct: string };
  middleBand?: { dct: string };
  regions?: Array<{ dct: string }>;
  verticalStrips?: Array<{ dct: string }>;
};

function collectSampleBandKeys(sample: BandSample): string[] {
  const keys: string[] = [...bandKeysFromDctHex(sample.centerCrop.dct)];
  if (sample.middleBand?.dct) {
    keys.push(...bandKeysFromDctHex(sample.middleBand.dct, "m:"));
  }
  for (const [index, region] of (sample.regions ?? []).entries()) {
    if (region?.dct) {
      keys.push(...bandKeysFromDctHex(region.dct, `r${index}:`));
    }
  }
  for (const [index, strip] of (sample.verticalStrips ?? []).entries()) {
    if (strip?.dct) {
      keys.push(...bandKeysFromDctHex(strip.dct, `s${index}:`));
    }
  }
  return keys;
}

/** All unique band keys for informative samples' crop DCT hashes. */
export function bandKeysFromSamples(samples: BandSample[]): string[] {
  const keys = new Set<string>();
  for (const sample of samples) {
    if (sample.informative === false) {
      continue;
    }
    for (const key of collectSampleBandKeys(sample)) {
      keys.add(key);
    }
  }
  return [...keys];
}

/** Rows to upsert into match_bands for one video's fingerprint. */
export function matchBandRowsFromSamples(
  samples: BandSample[],
): Array<{ bandKey: string; sampleIndex: number }> {
  const rows: Array<{ bandKey: string; sampleIndex: number }> = [];
  const seen = new Set<string>();
  for (const [sampleIndex, sample] of samples.entries()) {
    if (sample.informative === false) {
      continue;
    }
    for (const bandKey of collectSampleBandKeys(sample)) {
      const dedupe = `${bandKey}:${sampleIndex}`;
      if (seen.has(dedupe)) {
        continue;
      }
      seen.add(dedupe);
      rows.push({ bandKey, sampleIndex });
    }
  }
  return rows;
}
