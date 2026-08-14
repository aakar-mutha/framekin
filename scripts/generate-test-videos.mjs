/**
 * Generate a full matcher test matrix from one or more source MP4s.
 *
 * Each source → many variants covering aspect buckets, blur-pad, trim,
 * brightness, overlay, and low-res. A second source becomes a negative group.
 *
 * Usage:
 *   node scripts/generate-test-videos.mjs source.mp4
 *   node scripts/generate-test-videos.mjs --suite source-a.mp4 source-b.mp4
 *   node scripts/generate-test-videos.mjs --suite --upload source-a.mp4 source-b.mp4
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { expandCliGlobs } from "./_expand-globs.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const requireFromApi = createRequire(
  path.join(repoRoot, "apps", "api", "package.json"),
);
const ffmpegStatic = requireFromApi("ffmpeg-static");

const GROUP_LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

/** Basic 4-bucket exports (always generated). */
const BASIC_BUCKETS = {
  "9:16": {
    suffix: "__AS_9-16",
    tag: "bucket",
    vf: "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920",
  },
  "1:1_pad": {
    suffix: "__AS_1-1",
    tag: "blur-pad",
    vf: "scale=1080:1080:force_original_aspect_ratio=decrease,pad=1080:1080:(ow-iw)/2:(oh-ih)/2:color=black",
  },
  "4:5": {
    suffix: "__AS_4-5",
    tag: "bucket",
    vf: "scale=1080:1350:force_original_aspect_ratio=increase,crop=1080:1350",
  },
  "16:9": {
    suffix: "__AS_16-9",
    tag: "bucket",
    vf: "scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080",
  },
};

/** Extra edge-case variants (suite mode only). */
const SUITE_VARIANTS = [
  {
    suffix: "__AS_1-1_blurpad",
    tag: "blur-pad-realistic",
    description: "1:1 with blurred background (Cadence-style export)",
    filterComplex:
      "[0:v]scale=1080:1080:force_original_aspect_ratio=increase,crop=1080:1080,gblur=sigma=24[bg];" +
      "[0:v]scale=1080:-2[fg];" +
      "[bg][fg]overlay=(W-w)/2:(H-h)/2[v]",
  },
  {
    suffix: "__TRIM_9-16",
    tag: "trim",
    description: "Shorter cut of same creative (trim tolerance)",
    inputArgs: ["-ss", "1.5", "-t", "6"],
    vf: "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920",
  },
  {
    suffix: "__BRIGHT_9-16",
    tag: "brightness",
    description: "Brightness shift (+15%)",
    vf: "scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,eq=brightness=0.15:saturation=1.05",
  },
  {
    suffix: "__DARK_4-5",
    tag: "brightness",
    description: "Brightness shift (-15%)",
    vf: "scale=1080:1350:force_original_aspect_ratio=increase,crop=1080:1350,eq=brightness=-0.15",
  },
  {
    suffix: "__OVERLAY_16-9",
    tag: "overlay",
    description: "Lower-third bar + corner bug (no drawtext — Windows-safe)",
    vf:
      "scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080," +
      "drawbox=x=0:y=ih-140:w=iw:h=140:color=black@0.6:t=fill," +
      "drawbox=x=48:y=ih-110:w=520:h=72:color=white@0.85:t=fill," +
      "drawbox=x=iw-160:y=36:w=120:h=120:color=red@0.7:t=fill",
  },
  {
    suffix: "__LOWRES_9-16",
    tag: "low-res",
    description: "Upscaled from low resolution",
    // Force square pixels after the soft upscale so DAR stays 9:16 (inherited
    // landscape SAR previously mis-bucketed these as 16:9). Lanczos preserves
    // more edge structure than bilinear for perceptual hashing.
    vf: "scale=540:960,scale=1080:1920:flags=lanczos,setsar=1",
  },
  {
    suffix: "__OTHER_ultrawide",
    tag: "other-bucket",
    description: "Ultrawide 7:3 → Other bucket (no matching)",
    vf: "scale=1470:630:force_original_aspect_ratio=increase,crop=1470:630",
  },
];

function parseArgs(argv) {
  let upload = false;
  let suite = false;
  let outDir = path.join(repoRoot, "test", "fixtures", "generated");
  const sources = [];

  for (const arg of argv) {
    if (arg === "--upload") {
      upload = true;
      continue;
    }
    if (arg === "--suite") {
      suite = true;
      continue;
    }
    if (arg.startsWith("--out=")) {
      outDir = path.resolve(repoRoot, arg.slice("--out=".length));
      continue;
    }
    if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    }
    if (!arg.startsWith("-")) {
      sources.push(path.resolve(arg));
    }
  }

  return { upload, suite, outDir, sources };
}

function printHelp() {
  console.log(`usage: node scripts/generate-test-videos.mjs [options] <source.mp4> [...]

Modes:
  (default)   4 aspect-ratio buckets per source (9:16, 1:1, 4:5, 16:9)
  --suite     Full edge-case matrix per source (buckets + trim, brightness,
              overlay, low-res, ultrawide Other)

Options:
  --upload    Upload all generated files to local API after encoding
  --out=<dir> Output directory (default: test/fixtures/generated)

Multi-source:
  Pass 2+ MP4s in --suite mode. Each source is a separate creative group
  that should NOT match the others (negative controls).

Workflow:
  pnpm test:videos:download          # fetch 3 free sample clips
  pnpm test:videos:suite -- --upload test/fixtures/sources/*.mp4`);
}

function ffmpegPath() {
  if (!ffmpegStatic) {
    throw new Error("ffmpeg-static is not available on this platform");
  }
  return ffmpegStatic;
}

function runFfmpeg({ input, output, vf, filterComplex, inputArgs = [] }) {
  const args = [
    "-y",
    "-hide_banner",
    "-loglevel",
    "error",
    ...inputArgs,
    "-i",
    input,
  ];

  if (filterComplex) {
    args.push("-filter_complex", filterComplex, "-map", "[v]");
    if (inputArgs.length === 0) {
      args.push("-map", "0:a?");
    }
  } else {
    args.push("-vf", vf);
  }

  args.push(
    "-c:v",
    "libx264",
    "-preset",
    "fast",
    "-crf",
    "23",
    "-c:a",
    "aac",
    "-b:a",
    "128k",
    "-shortest",
    "-movflags",
    "+faststart",
    output,
  );

  const result = spawnSync(ffmpegPath(), args, {
    stdio: "inherit",
    env: {
      ...process.env,
      // Avoid noisy fontconfig warnings if any filter touches fonts (Windows).
      FONTCONFIG_FILE: process.env.FONTCONFIG_FILE ?? "",
    },
  });
  if (result.status !== 0) {
    throw new Error(`ffmpeg failed for ${output} (exit ${result.status})`);
  }
}

function defaultStem(sourcePath, groupIndex) {
  const base = path
    .basename(sourcePath, path.extname(sourcePath))
    .replace(/[^\w.-]+/g, "_");
  const letter = GROUP_LETTERS[groupIndex] ?? String(groupIndex + 1);
  return `group${letter}_${base}`;
}

async function uploadFiles(files) {
  const batchSize = 10;
  const url = process.env.UPLOAD_URL ?? "http://localhost:8080/upload";

  for (let i = 0; i < files.length; i += batchSize) {
    const batch = files.slice(i, i + batchSize);
    const form = new FormData();
    for (const filePath of batch) {
      const buf = fs.readFileSync(filePath);
      form.append(
        "files",
        new Blob([buf], { type: "video/mp4" }),
        path.basename(filePath),
      );
    }
    console.log(
      `\nUploading batch ${Math.floor(i / batchSize) + 1} (${batch.length} files) → ${url}`,
    );
    const res = await fetch(url, { method: "POST", body: form });
    const text = await res.text();
    console.log(`HTTP ${res.status}`);
    if (!res.ok) {
      console.error(text.slice(0, 2000));
      process.exit(1);
    }
  }
}

function writeManifest(outDir, entries) {
  const manifestPath = path.join(outDir, "manifest.json");
  fs.writeFileSync(manifestPath, JSON.stringify(entries, null, 2));
  return manifestPath;
}

const rawArgv = process.argv.slice(2);
const expandedArgv = [];
for (const arg of rawArgv) {
  if (arg.startsWith("-")) {
    expandedArgv.push(arg);
  } else {
    expandedArgv.push(
      ...(await expandCliGlobs([arg], { label: "source MP4" })),
    );
  }
}

const { upload, suite, outDir, sources } = parseArgs(expandedArgv);

if (sources.length === 0) {
  console.error("No source MP4s given. Run with --help for usage.");
  process.exit(1);
}

for (const source of sources) {
  if (!fs.existsSync(source)) {
    console.error(`Source not found: ${source}`);
    process.exit(1);
  }
}

fs.mkdirSync(outDir, { recursive: true });

const generated = [];
const manifest = [];

for (let groupIndex = 0; groupIndex < sources.length; groupIndex++) {
  const source = sources[groupIndex];
  const stem = defaultStem(source, groupIndex);
  const groupId = GROUP_LETTERS[groupIndex] ?? String(groupIndex + 1);

  console.log(`\n=== Group ${groupId}: ${path.basename(source)} → ${stem} ===`);

  const variants = [
    ...Object.entries(BASIC_BUCKETS).map(([bucket, spec]) => ({
      ...spec,
      bucket,
      description: `Canonical ${bucket} bucket`,
    })),
    ...(suite ? SUITE_VARIANTS : []),
  ];

  for (const variant of variants) {
    const output = path.join(outDir, `${stem}${variant.suffix}.mp4`);
    console.log(`  ${variant.tag ?? variant.bucket}: ${path.basename(output)}`);
    if (variant.description) {
      console.log(`    ${variant.description}`);
    }

    runFfmpeg({
      input: source,
      output,
      vf: variant.vf,
      filterComplex: variant.filterComplex,
      inputArgs: variant.inputArgs,
    });

    generated.push(output);
    manifest.push({
      file: path.basename(output),
      group: groupId,
      tag: variant.tag ?? variant.bucket,
      expected: variant.tag === "other-bucket" ? "shelf-other" : "match-group",
      description: variant.description ?? `Bucket ${variant.bucket}`,
    });
  }
}

const manifestPath = writeManifest(outDir, manifest);

console.log(
  `\nDone. ${generated.length} file(s) in ${path.relative(repoRoot, outDir)}/`,
);
console.log(`Manifest: ${path.relative(repoRoot, manifestPath)}`);
console.log("\nExpected results:");
console.log(
  `  • ${sources.length} creative group(s) — variants within each group should match`,
);
if (sources.length > 1) {
  console.log("  • Different groups should NOT match each other");
}
console.log("  • *__OTHER_ultrawide.mp4 → Other bucket / shelf (no matching)");

if (!upload) {
  console.log("\nUpload:");
  console.log("  pnpm test:videos:upload -- test/fixtures/generated/*.mp4");
  console.log("  — or re-run with --upload");
} else {
  await uploadFiles(generated);
  console.log("\nUploaded. Open http://localhost:3000 and verify groups.");
}
