import type { DualHash, FrameFingerprint } from "../../src/shared/types";

import sharp from "sharp";
import { describe, expect, it } from "vitest";

import { computeMultiCropHashes } from "../../src/fingerprint/phash";
import { centerCropSsim } from "../../src/fingerprint/ssim";
import { alignAndScore } from "../../src/score/align";
import {
  hammingDistance,
  compareFramePair,
  isEligiblePair,
  pairConfidence,
  trimmedMean,
  dualHashSimilarity,
  MATCH_GATES,
  maxCenterHashSimilarity,
  passesCenterPrefilter,
  passesSsimGate,
  selectWinningContentCrops,
  sharpCropSimilarity,
  meanAlignedCropSsim,
  regionForCropRef,
} from "../../src/score/pairs";

function hexHash(seed: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < seed.length; i++) {
    const c = seed.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c << (i % 16);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const chunk = `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0).toString(16).padStart(8, "0")}`;
  // 256-bit hashes are 64 hex chars — repeat deterministic chunks.
  return (chunk + chunk + chunk + chunk).slice(0, 64);
}

function dual(seed: string): DualHash {
  return {
    dct: hexHash(`${seed}-dct`),
    whash: hexHash(`${seed}-whash`),
    sharp: true,
  };
}

function soft(hash: DualHash): DualHash {
  return { ...hash, sharp: false };
}

function makeSample(index: number, base: string): FrameFingerprint {
  const suffix = `${base}-${index}`;
  return {
    tMs: index * 1000,
    informative: true,
    fullFrame: dual(`${suffix}-full`),
    centerCrop: dual(`${suffix}-center`),
    middleBand: dual(`${suffix}-middle`),
    regions: [dual(`${suffix}-r0`), dual(`${suffix}-r1`), dual(`${suffix}-r2`)],
    verticalStrips: [],
  };
}

function makeMatchingFingerprints(
  prefix: string,
  count = 24,
): FrameFingerprint[] {
  return Array.from({ length: count }, (_, i) =>
    makeSample(i, `${prefix}-${i}`),
  );
}

describe("MATCH_GATES (no-gaming lock)", () => {
  it("keeps hard gates at the documented thresholds", () => {
    // cropEmbed* thresholds are reject-only — never accept/rescue criteria.
    expect(MATCH_GATES).toEqual({
      hashMatchThreshold: 0.2,
      overlapCoverageThreshold: 0.6,
      minDistinctMatches: 2,
      minVisualScore: 0.75,
      trimKeepRatio: 0.8,
      centerPrefilterMin: 0.55,
      minSsim: 0.35,
      cropEmbedEarlyReject: 0.4,
      cropEmbedMinSamples: 4,
    });
  });
});

describe("center prefilter", () => {
  it("passes when any informative center crops agree", () => {
    const shared = dual("prefilter-center");
    const a = [{ ...makeSample(0, "a"), centerCrop: shared }];
    const b = [{ ...makeSample(0, "b"), centerCrop: shared }];
    expect(maxCenterHashSimilarity(a, b)).toBe(1);
    expect(passesCenterPrefilter(a, b)).toBe(true);
  });

  it("rejects clearly unrelated centers", () => {
    const zeros: DualHash = {
      dct: "0".repeat(64),
      whash: "0".repeat(64),
      sharp: true,
    };
    const ones: DualHash = {
      dct: "f".repeat(64),
      whash: "f".repeat(64),
      sharp: true,
    };
    const a = [{ ...makeSample(0, "a"), centerCrop: zeros, middleBand: zeros }];
    const b = [{ ...makeSample(0, "b"), centerCrop: ones, middleBand: ones }];
    expect(maxCenterHashSimilarity(a, b)).toBe(0);
    expect(passesCenterPrefilter(a, b)).toBe(false);
  });
});

describe("hammingDistance", () => {
  it("returns 0 for identical hashes", () => {
    expect(hammingDistance("abc", "abc")).toBe(0);
  });

  it("counts differing hex chars", () => {
    expect(hammingDistance("abcd", "abce")).toBe(1);
  });
});

describe("dualHashSimilarity", () => {
  it("averages DCT and wHash (both must agree)", () => {
    const a: DualHash = {
      dct: "0".repeat(64),
      whash: "0".repeat(64),
      sharp: true,
    };
    const b: DualHash = {
      dct: "0".repeat(64),
      whash: "f".repeat(64),
      sharp: true,
    };
    // dct identical → 1; whash fully different → 0; mean → 0.5
    expect(dualHashSimilarity(a, b)).toBeCloseTo(0.5, 10);
  });

  it("stays high when both hashes agree", () => {
    const shared: DualHash = {
      dct: "a".repeat(64),
      whash: "b".repeat(64),
      sharp: true,
    };
    expect(dualHashSimilarity(shared, shared)).toBe(1);
  });
});

describe("sharpCropSimilarity", () => {
  it("returns null when either crop is unsharp", () => {
    const a = dual("a");
    const b = { ...dual("a"), sharp: false };
    expect(sharpCropSimilarity(a, b)).toBeNull();
  });
});

describe("trimmedMean", () => {
  it("averages the strongest 80% of scores", () => {
    expect(trimmedMean([0.1, 0.9, 0.95, 0.92, 0.88])).toBeCloseTo(
      (0.95 + 0.92 + 0.9 + 0.88) / 4,
      10,
    );
  });
});

describe("compareFramePair", () => {
  it("scores identical frames highly", () => {
    const frame = makeSample(0, "same");
    expect(compareFramePair(frame, frame, "9:16", "1:1")).toBeGreaterThan(0.9);
  });

  it("scores unrelated frames low", () => {
    const zeros: DualHash = {
      dct: "0".repeat(64),
      whash: "0".repeat(64),
      sharp: true,
    };
    const ones: DualHash = {
      dct: "f".repeat(64),
      whash: "f".repeat(64),
      sharp: true,
    };
    const a = {
      ...makeSample(0, "aaa"),
      fullFrame: zeros,
      centerCrop: zeros,
      middleBand: zeros,
      regions: [zeros, zeros, zeros] as [DualHash, DualHash, DualHash],
    };
    const b = {
      ...makeSample(0, "zzz"),
      fullFrame: ones,
      centerCrop: ones,
      middleBand: ones,
      regions: [ones, ones, ones] as [DualHash, DualHash, DualHash],
    };
    expect(compareFramePair(a, b, "9:16", "16:9")).toBe(0);
  });

  it("excludes unsharp content crops from the max when sharp crops exist", () => {
    const shared = dual("shared-center");
    const noiseFull: DualHash = {
      dct: "0".repeat(64),
      whash: "0".repeat(64),
      sharp: true,
    };
    const noiseFullB: DualHash = {
      dct: "f".repeat(64),
      whash: "f".repeat(64),
      sharp: true,
    };
    const a = {
      ...makeSample(0, "a"),
      centerCrop: { ...shared, sharp: false },
      middleBand: noiseFull,
      fullFrame: noiseFull,
    };
    const b = {
      ...makeSample(0, "b"),
      centerCrop: shared,
      middleBand: noiseFullB,
      fullFrame: noiseFullB,
    };
    const withSharpCenter = compareFramePair(
      { ...a, centerCrop: shared },
      {
        ...b,
        centerCrop: shared,
        middleBand: noiseFullB,
        fullFrame: noiseFullB,
      },
      "9:16",
      "1:1",
    );
    const withUnsharpCenter = compareFramePair(a, b, "9:16", "1:1");
    expect(withSharpCenter).toBeGreaterThanOrEqual(0.8);
    expect(withUnsharpCenter).toBeLessThan(0.2);
  });

  it("falls back to soft crops when every content crop is unsharp (low-res)", () => {
    const shared = dual("lowres-center");
    const a = {
      ...makeSample(0, "low-a"),
      centerCrop: soft(shared),
      middleBand: soft(shared),
      fullFrame: soft(shared),
      regions: [soft(shared), soft(shared), soft(shared)] as [
        DualHash,
        DualHash,
        DualHash,
      ],
    };
    const b = {
      ...makeSample(0, "low-b"),
      centerCrop: soft(shared),
      middleBand: soft(shared),
      fullFrame: soft(shared),
      regions: [soft(shared), soft(shared), soft(shared)] as [
        DualHash,
        DualHash,
        DualHash,
      ],
    };
    expect(compareFramePair(a, b, "9:16", "1:1")).toBeGreaterThanOrEqual(0.9);
  });

  it("prefers middle band / center when pairing 1:1 with tall", () => {
    const sharedCenter = dual("shared-center");
    const sharedMiddle = dual("shared-middle");
    const tall = {
      ...makeSample(0, "tall"),
      centerCrop: sharedCenter,
      middleBand: sharedMiddle,
      fullFrame: dual("tall-full"),
    };
    const square = {
      ...makeSample(0, "sq"),
      fullFrame: dual("noise-full"),
      centerCrop: sharedCenter,
      middleBand: sharedMiddle,
    };
    const withShared = compareFramePair(tall, square, "9:16", "1:1");
    const withoutShared = compareFramePair(
      {
        ...tall,
        centerCrop: dual("bad-center"),
        middleBand: dual("bad-middle"),
      },
      square,
      "9:16",
      "1:1",
    );
    expect(withShared).toBeGreaterThan(withoutShared);
    expect(withShared).toBeGreaterThanOrEqual(0.8);
  });

  it("scores crop pairs high when middle band and center agree", () => {
    const sharedCenter = dual("crop-center");
    const sharedMiddle = dual("crop-middle");
    const sharedMid = dual("crop-mid");
    const tall = {
      ...makeSample(0, "916"),
      centerCrop: sharedCenter,
      middleBand: sharedMiddle,
      fullFrame: dual("916-full"),
      regions: [dual("916-edge0"), sharedMid, dual("916-edge2")] as [
        DualHash,
        DualHash,
        DualHash,
      ],
    };
    const fourFive = {
      ...makeSample(0, "45"),
      centerCrop: sharedCenter,
      middleBand: sharedMiddle,
      fullFrame: dual("45-full"),
      regions: [dual("45-edge0"), sharedMid, dual("45-edge2")] as [
        DualHash,
        DualHash,
        DualHash,
      ],
    };
    const score = compareFramePair(tall, fourFive, "9:16", "4:5");
    expect(score).toBeGreaterThan(0.85);
  });

  it("matches wide↔tall when tall full frame agrees with a portrait strip", () => {
    const sharedStrip = dual("wide-strip");
    const wide = {
      ...makeSample(0, "wide"),
      fullFrame: dual("wide-full-noise"),
      centerCrop: dual("wide-center-noise"),
      middleBand: dual("wide-mid-noise"),
      regions: [
        dual("wide-left-noise"),
        dual("wide-mid-noise2"),
        dual("wide-right-noise"),
      ] as [DualHash, DualHash, DualHash],
      verticalStrips: [
        dual("strip-0"),
        sharedStrip,
        dual("strip-2"),
        dual("strip-3"),
        dual("strip-4"),
      ],
    };
    const tall = {
      ...makeSample(0, "tall"),
      fullFrame: sharedStrip,
      centerCrop: dual("tall-center-noise"),
      middleBand: dual("tall-mid-noise"),
    };
    const score = compareFramePair(wide, tall, "16:9", "4:5");
    expect(score).toBeGreaterThanOrEqual(0.9);
    expect(dualHashSimilarity(wide.centerCrop, tall.centerCrop)).toBeLessThan(
      0.55,
    );
  });
});

describe("alignAndScore", () => {
  it("matches trimmed subsequences with different lengths", () => {
    const long = makeMatchingFingerprints("cadence");
    const short = long.slice(2, 8);
    const result = alignAndScore(long, short, "9:16", "16:9");
    expect(result.visualHardGatesPass).toBe(true);
    expect(result.visualScore).toBeGreaterThan(0.85);
    expect(result.bestOffset).toBe(2);
  });

  it("uses informative sample counts for minOverlap (not total SAMPLE_COUNT)", () => {
    // Full 24-slot timeline with many flat pads — only 6 informative frames
    // overlap a short trim. minOverlap must not require 12 pairs.
    const long = Array.from({ length: 24 }, (_, i) => {
      const sample = makeSample(i, `pad-${i}`);
      if (i < 4 || i > 15) {
        return { ...sample, informative: false };
      }
      return makeSample(i, `body-${i}`);
    });
    const short = long.slice(6, 12).map((sample, j) => ({
      ...sample,
      tMs: j * 1000,
      informative: true,
    }));
    // Overwrite short hashes to match long body indexes 6..11.
    for (let j = 0; j < short.length; j++) {
      short[j] = { ...long[6 + j], tMs: j * 1000, informative: true };
    }
    const result = alignAndScore(long, short, "9:16", "16:9");
    expect(result.visualHardGatesPass).toBe(true);
    expect(result.overlapSamples).toBeGreaterThanOrEqual(2);
    expect(result.overlapSamples).toBeLessThan(12);
  });

  it("matches re-sampled trims via tMs alignment (not array slice)", () => {
    // Long source: 24 samples over 24s. Trim 2s–8s re-sampled to 12 frames
    // across the 6s window — indexes are not a contiguous subsequence.
    const long = makeMatchingFingerprints("source-cadence", 24);
    const trimStartMs = 2000;
    const trimEndMs = 8000;
    const resampledCount = 12;
    const short: FrameFingerprint[] = Array.from(
      { length: resampledCount },
      (_, j) => {
        const tMs =
          trimStartMs +
          (j / Math.max(1, resampledCount - 1)) * (trimEndMs - trimStartMs);
        const nearest = long.reduce(
          (best, sample, index) => {
            const delta = Math.abs(sample.tMs - tMs);
            return delta < best.delta ? { index, delta } : best;
          },
          { index: 0, delta: Infinity },
        );
        const source = long[nearest.index];
        return {
          ...source,
          tMs: tMs - trimStartMs,
        };
      },
    );
    const result = alignAndScore(long, short, "9:16", "16:9");
    expect(result.visualHardGatesPass).toBe(true);
    expect(result.visualScore).toBeGreaterThan(0.85);
    expect(result.alignedPairs.length).toBeGreaterThanOrEqual(4);
  });

  it("passes gates for near-threshold blur-pad reframes", () => {
    const zero: DualHash = {
      dct: "0".repeat(64),
      whash: "0".repeat(64),
      sharp: true,
    };
    const ones: DualHash = {
      dct: "f".repeat(64),
      whash: "f".repeat(64),
      sharp: true,
    };
    const samplesA = Array.from({ length: 24 }, (_, i) => ({
      tMs: i * 1000,
      informative: true,
      fullFrame: zero,
      centerCrop: dual(`shared-center-${i}`),
      middleBand: dual(`shared-middle-${i}`),
      regions: [dual(`a-r0-${i}`), dual(`a-r1-${i}`), dual(`a-r2-${i}`)] as [
        DualHash,
        DualHash,
        DualHash,
      ],
      verticalStrips: [] as DualHash[],
    }));
    const samplesB = Array.from({ length: 24 }, (_, i) => ({
      tMs: i * 1000,
      informative: true,
      fullFrame: ones,
      centerCrop: dual(`shared-center-${i}`),
      middleBand: dual(`shared-middle-${i}`),
      regions: [dual(`b-r0-${i}`), dual(`b-r1-${i}`), dual(`b-r2-${i}`)] as [
        DualHash,
        DualHash,
        DualHash,
      ],
      verticalStrips: [] as DualHash[],
    }));
    const result = alignAndScore(samplesA, samplesB, "4:5", "1:1");
    expect(result.visualScore).toBeCloseTo(0.9, 10);
    expect(result.visualHardGatesPass).toBe(true);
  });

  it("skips non-informative frames so black intros cannot drive matches", () => {
    const shared = makeMatchingFingerprints("shared", 4);
    const withBlackPad: FrameFingerprint[] = [
      { ...makeSample(0, "black"), informative: false },
      ...shared,
      { ...makeSample(99, "black-end"), informative: false },
    ];
    const result = alignAndScore(withBlackPad, shared, "9:16", "1:1");
    expect(result.visualHardGatesPass).toBe(true);
    expect(result.overlapSamples).toBe(4);
  });

  it("rejects unrelated videos", () => {
    const a = makeMatchingFingerprints("alpha");
    const b = makeMatchingFingerprints("beta");
    const result = alignAndScore(a, b, "9:16", "1:1");
    expect(result.visualHardGatesPass).toBe(false);
  });
});

describe("passesSsimGate", () => {
  it("requires mean SSIM ≥ minSsim", () => {
    expect(passesSsimGate(0.45)).toBe(true);
    expect(passesSsimGate(0.1)).toBe(false);
    expect(passesSsimGate(Number.NaN)).toBe(false);
  });
});

describe("selectWinningContentCrops", () => {
  it("picks the shared portrait strip for wide↔tall pairs", () => {
    const sharedStrip = dual("wide-strip-win");
    const wide: FrameFingerprint = {
      ...makeSample(0, "wide"),
      middleBand: dual("wide-mid-noise"),
      regions: [dual("r0"), dual("r1"), dual("r2")],
      verticalStrips: [
        dual("strip-0"),
        sharedStrip,
        dual("strip-2"),
        dual("strip-3"),
        dual("strip-4"),
      ],
    };
    const tall: FrameFingerprint = {
      ...makeSample(0, "tall"),
      fullFrame: sharedStrip,
      centerCrop: dual("tall-center-noise"),
      middleBand: dual("tall-mid-noise"),
    };
    const won = selectWinningContentCrops(wide, tall, "16:9", "9:16");
    expect(won.cropA).toEqual({ kind: "verticalStrip", index: 1 });
    expect(won.cropB).toEqual({ kind: "full" });
  });

  it("falls back to center×center for blur-pad when centers agree", () => {
    const shared = dual("blur-center");
    const a: FrameFingerprint = {
      ...makeSample(0, "a"),
      centerCrop: shared,
      middleBand: dual("a-mid"),
    };
    const b: FrameFingerprint = {
      ...makeSample(0, "b"),
      centerCrop: shared,
      middleBand: dual("b-mid"),
    };
    expect(selectWinningContentCrops(a, b, "9:16", "1:1")).toEqual({
      cropA: { kind: "center" },
      cropB: { kind: "center" },
    });
  });
});

describe("meanAlignedCropSsim (geometry)", () => {
  it("scores high when verifying the strip that hashing would pick", async () => {
    // Wide canvas: distinctive vertical band on the left; right side flat noise color.
    const subject = await sharp({
      create: {
        width: 432,
        height: 540,
        channels: 3,
        background: { r: 20, g: 180, b: 90 },
      },
    })
      .png()
      .toBuffer();
    // Paint a checker pattern into subject so SSIM has structure.
    const patterned = await sharp(subject)
      .composite([
        {
          input: await sharp({
            create: {
              width: 108,
              height: 108,
              channels: 3,
              background: { r: 220, g: 40, b: 40 },
            },
          })
            .png()
            .toBuffer(),
          left: 40,
          top: 80,
        },
        {
          input: await sharp({
            create: {
              width: 160,
              height: 200,
              channels: 3,
              background: { r: 40, g: 40, b: 220 },
            },
          })
            .png()
            .toBuffer(),
          left: 160,
          top: 220,
        },
      ])
      .png()
      .toBuffer();

    const wide = await sharp({
      create: {
        width: 1920,
        height: 1080,
        channels: 3,
        background: { r: 8, g: 8, b: 8 },
      },
    })
      .composite([
        {
          input: await sharp(patterned)
            .resize(864, 1080, { fit: "fill" })
            .png()
            .toBuffer(),
          left: 0,
          top: 0,
        },
      ])
      .jpeg()
      .toBuffer();

    const tall = await sharp(patterned)
      .resize(864, 1080, { fit: "fill" })
      .jpeg()
      .toBuffer();

    const [wideHashes, tallHashes] = await Promise.all([
      computeMultiCropHashes(wide),
      computeMultiCropHashes(tall),
    ]);

    const sampleWide: FrameFingerprint = {
      tMs: 0,
      informative: true,
      ...wideHashes,
    };
    const sampleTall: FrameFingerprint = {
      tMs: 0,
      informative: true,
      ...tallHashes,
    };

    const won = selectWinningContentCrops(
      sampleWide,
      sampleTall,
      "16:9",
      "9:16",
    );
    // Winning crop on the wide side should be a left-ish strip / region, not
    // relying solely on geometric center (which is mostly black padding).
    expect(won.cropA.kind).not.toBe("center");

    const centerOnly = await centerCropSsim(wide, tall);
    const aligned = await meanAlignedCropSsim(
      new Map([[0, wide]]),
      new Map([[0, tall]]),
      [sampleWide],
      [sampleTall],
      { bestOffset: 0, alignedPairs: [{ indexA: 0, indexB: 0 }] },
      "16:9",
      "9:16",
    );

    expect(aligned).not.toBeNull();
    if (aligned === null) {
      throw new Error("expected aligned SSIM");
    }
    expect(aligned).toBeGreaterThan(MATCH_GATES.minSsim);
    expect(aligned).toBeGreaterThan(centerOnly + 0.15);
  });

  it("regionForCropRef matches vertical strip geometry used at hash time", () => {
    const strips = [0, 1, 2, 3, 4].map((index) =>
      regionForCropRef(1920, 1080, { kind: "verticalStrip", index }),
    );
    expect(strips.every((r) => r !== null)).toBe(true);
    const firstStrip = strips[0];
    const lastStrip = strips[4];
    if (!firstStrip || !lastStrip) {
      throw new Error("expected all vertical strips");
    }
    expect(firstStrip.left).toBe(0);
    expect(lastStrip.left + lastStrip.width).toBe(1920);
  });
});

describe("isEligiblePair", () => {
  it("allows cross-bucket ready pairs", () => {
    expect(
      isEligiblePair(
        { status: "ready", ratioBucket: "9:16" },
        { status: "ready", ratioBucket: "1:1" },
      ),
    ).toBe(true);
  });

  it("allows same-bucket ready pairs", () => {
    expect(
      isEligiblePair(
        { status: "ready", ratioBucket: "9:16" },
        { status: "ready", ratioBucket: "9:16" },
      ),
    ).toBe(true);
  });

  it("rejects Other bucket", () => {
    expect(
      isEligiblePair(
        { status: "ready", ratioBucket: "9:16" },
        { status: "other", ratioBucket: "Other" },
      ),
    ).toBe(false);
  });
});

describe("pairConfidence", () => {
  it("applies audio bonus only after visual gates pass", () => {
    expect(
      pairConfidence({
        visualHardGatesPass: false,
        visualScore: 0.5,
        audioAgreementScore: 1,
        bothHaveUsableAudio: true,
      }),
    ).toBeNull();

    expect(
      pairConfidence({
        visualHardGatesPass: true,
        visualScore: 0.9,
        audioAgreementScore: 0.1,
        bothHaveUsableAudio: true,
      }),
    ).toBe(1);
  });
});
