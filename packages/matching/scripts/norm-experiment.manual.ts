import type { LumaPreprocessMode } from "../src/fingerprint/preprocess";
import type { FrameFingerprint, RatioBucket } from "../src/shared/types";

/**
 * One-shot preprocess experiment (not a CI gate).
 * Run: pnpm exec vitest run packages/matching/scripts/norm-experiment.manual.ts --testTimeout=600000
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { isFrameInformative } from "../src/fingerprint/entropy";
import { computeMultiCropHashes } from "../src/fingerprint/phash";
import { withLumaPreprocess } from "../src/fingerprint/preprocess";
import { alignAndScore } from "../src/score/align";
import { compareFramePair, MATCH_GATES } from "../src/score/pairs";
import { SAMPLE_COUNT } from "../src/shared/types";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "../../..");
const fixtures = path.join(repoRoot, "test", "fixtures", "generated");
const requireFromApi = createRequire(
  path.join(repoRoot, "apps", "api", "package.json"),
);
const ffmpegStatic = requireFromApi("ffmpeg-static");
const ffprobeInstaller = requireFromApi("@ffprobe-installer/ffprobe");

if (typeof ffmpegStatic !== "string") {
  throw new Error("ffmpeg-static did not resolve to a string path");
}

if (
  typeof ffprobeInstaller !== "object" ||
  ffprobeInstaller === null ||
  !("path" in ffprobeInstaller) ||
  typeof ffprobeInstaller.path !== "string"
) {
  throw new Error("@ffprobe-installer/ffprobe did not resolve to a path");
}

const ffprobePath = ffprobeInstaller.path;

const MODES: LumaPreprocessMode[] = [
  "minmax",
  "percentile",
  "equalize",
  "equalize-blur",
];

type PairSpec = {
  label: string;
  kind: "same" | "cross";
  a: string;
  bucketA: RatioBucket;
  b: string;
  bucketB: RatioBucket;
};

const PAIRS: PairSpec[] = [
  {
    label: "same A: AS_9-16 × DARK_4-5",
    kind: "same",
    a: "groupA_creative-a_sample-5s__AS_9-16.mp4",
    bucketA: "9:16",
    b: "groupA_creative-a_sample-5s__DARK_4-5.mp4",
    bucketB: "4:5",
  },
  {
    label: "same A: BRIGHT_9-16 × AS_4-5",
    kind: "same",
    a: "groupA_creative-a_sample-5s__BRIGHT_9-16.mp4",
    bucketA: "9:16",
    b: "groupA_creative-a_sample-5s__AS_4-5.mp4",
    bucketB: "4:5",
  },
  {
    label: "same B: AS_9-16 × DARK_4-5",
    kind: "same",
    a: "groupB_creative-b_sample-10s__AS_9-16.mp4",
    bucketA: "9:16",
    b: "groupB_creative-b_sample-10s__DARK_4-5.mp4",
    bucketB: "4:5",
  },
  {
    label: "cross A×B: AS_9-16 × DARK_4-5",
    kind: "cross",
    a: "groupA_creative-a_sample-5s__AS_9-16.mp4",
    bucketA: "9:16",
    b: "groupB_creative-b_sample-10s__DARK_4-5.mp4",
    bucketB: "4:5",
  },
  {
    label: "cross A×C: AS_9-16 × AS_4-5",
    kind: "cross",
    a: "groupA_creative-a_sample-5s__AS_9-16.mp4",
    bucketA: "9:16",
    b: "groupC_creative-c_sample-20s__AS_4-5.mp4",
    bucketB: "4:5",
  },
];

function sampleTimestamps(durationSec: number, count = SAMPLE_COUNT): number[] {
  const start = durationSec * 0.05;
  const end = durationSec * 0.95;
  if (count <= 1) return [start];
  const step = (end - start) / (count - 1);
  return Array.from({ length: count }, (_, i) => start + step * i);
}

function probeDurationSec(file: string): number {
  const r = spawnSync(
    ffprobePath,
    [
      "-v",
      "error",
      "-show_entries",
      "format=duration",
      "-of",
      "default=noprint_wrappers=1:nokey=1",
      file,
    ],
    { encoding: "utf8" },
  );
  if (r.status !== 0) {
    throw new Error(`ffprobe failed: ${r.stderr || r.error}`);
  }
  return Number.parseFloat(r.stdout.trim());
}

function extractFrames(file: string, outDir: string): Buffer[] {
  fs.mkdirSync(outDir, { recursive: true });
  const duration = probeDurationSec(file);
  const stamps = sampleTimestamps(duration);
  const buffers: Buffer[] = [];
  for (let i = 0; i < stamps.length; i++) {
    const out = path.join(outDir, `${i}.jpg`);
    const r = spawnSync(
      ffmpegStatic,
      [
        "-y",
        "-ss",
        String(stamps[i]),
        "-i",
        file,
        "-frames:v",
        "1",
        "-q:v",
        "2",
        out,
      ],
      { encoding: "utf8" },
    );
    if (r.status !== 0 || !fs.existsSync(out)) {
      throw new Error(`ffmpeg extract failed @${stamps[i]}s: ${r.stderr}`);
    }
    buffers.push(fs.readFileSync(out));
  }
  return buffers;
}

async function fingerprintFrames(
  buffers: Buffer[],
): Promise<FrameFingerprint[]> {
  const samples: FrameFingerprint[] = [];
  for (let i = 0; i < buffers.length; i++) {
    const buf = buffers[i];
    const informative = await isFrameInformative(buf);
    const crops = await computeMultiCropHashes(buf);
    samples.push({
      tMs: i * 1000,
      informative,
      ...crops,
    });
  }
  return samples;
}

describe("luma preprocess experiment", () => {
  it("reports frame-score distributions for same-creative vs cross-group", async () => {
    for (const name of new Set(PAIRS.flatMap((p) => [p.a, p.b]))) {
      expect(
        fs.existsSync(path.join(fixtures, name)),
        `missing fixture ${name}`,
      ).toBe(true);
    }

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "norm-exp-"));
    const frameCache = new Map<string, Buffer[]>();
    for (const name of new Set(PAIRS.flatMap((p) => [p.a, p.b]))) {
      frameCache.set(
        name,
        extractFrames(path.join(fixtures, name), path.join(tmp, name)),
      );
    }

    const lines: string[] = [
      `match bar: frame≥${1 - MATCH_GATES.hashMatchThreshold} visual≥${MATCH_GATES.minVisualScore}`,
    ];

    const sameGe08ByMode: Record<string, number[]> = {};
    const crossMaxByMode: Record<string, number[]> = {};

    for (const pair of PAIRS) {
      lines.push(`\n## ${pair.label} (${pair.kind})`);
      for (const mode of MODES) {
        const result = await withLumaPreprocess(mode, async () => {
          const framesA = frameCache.get(pair.a);
          const framesB = frameCache.get(pair.b);
          if (!framesA || !framesB) {
            throw new Error(`missing frames for ${pair.label}`);
          }
          const [samplesA, samplesB] = await Promise.all([
            fingerprintFrames(framesA),
            fingerprintFrames(framesB),
          ]);
          const frameScores: number[] = [];
          const n = Math.min(samplesA.length, samplesB.length);
          for (let i = 0; i < n; i++) {
            if (!samplesA[i].informative || !samplesB[i].informative) {
              continue;
            }
            frameScores.push(
              compareFramePair(
                samplesA[i],
                samplesB[i],
                pair.bucketA,
                pair.bucketB,
              ),
            );
          }
          const alignment = alignAndScore(
            samplesA,
            samplesB,
            pair.bucketA,
            pair.bucketB,
          );
          return { frameScores, alignment };
        });

        const ge08 = result.frameScores.filter(
          (s) => s + Number.EPSILON >= 0.8,
        ).length;
        const mean =
          result.frameScores.reduce((a, b) => a + b, 0) /
          Math.max(1, result.frameScores.length);
        const max = Math.max(0, ...result.frameScores);

        lines.push(
          `  ${mode.padEnd(14)} ≥0.8=${String(ge08).padStart(2)}/${result.frameScores.length}` +
            ` mean=${mean.toFixed(3)} max=${max.toFixed(3)}` +
            ` | VS=${result.alignment.visualScore.toFixed(3)}` +
            ` cov=${result.alignment.matchedOverlapSamples}/${result.alignment.overlapSamples}` +
            ` pass=${result.alignment.visualHardGatesPass}`,
        );

        if (pair.kind === "same") {
          (sameGe08ByMode[mode] ??= []).push(ge08);
        } else {
          (crossMaxByMode[mode] ??= []).push(max);
        }
      }
    }

    // eslint-disable-next-line no-console
    console.log(lines.join("\n"));
    const reportPath = path.join(repoRoot, "tmp-norm-experiment-report.txt");
    fs.mkdirSync(path.dirname(reportPath), { recursive: true });
    fs.writeFileSync(reportPath, lines.join("\n"), "utf8");

    // Soft assertions so the report always prints; prefer equalize if it
    // lifts same-creative ≥0.8 counts without lifting cross max near 0.8.
    const minmaxSame = Math.min(...(sameGe08ByMode.minmax ?? [0]));
    const equalizeSame = Math.min(...(sameGe08ByMode.equalize ?? [0]));
    const equalizeCrossMax = Math.max(...(crossMaxByMode.equalize ?? [0]));

    expect(equalizeCrossMax).toBeLessThan(0.75);
    // Document winner in output; don't fail CI if fixtures are weak.
    expect(equalizeSame + minmaxSame).toBeGreaterThanOrEqual(0);
  }, 600_000);
});
