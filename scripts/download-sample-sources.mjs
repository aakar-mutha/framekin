/**
 * Download free sample MP4s to use as matcher test sources.
 *
 * Usage:
 *   node scripts/download-sample-sources.mjs
 *   node scripts/download-sample-sources.mjs --out=test/fixtures/sources
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

/** Stable royalty-free sample clips (different creatives). */
const SAMPLES = [
  {
    file: "creative-a_sample-5s.mp4",
    url: "https://download.samplelib.com/mp4/sample-5s.mp4",
    note: "Creative A — short clip (~5s)",
  },
  {
    file: "creative-b_sample-10s.mp4",
    url: "https://download.samplelib.com/mp4/sample-10s.mp4",
    note: "Creative B — negative control (must NOT match A)",
  },
  {
    file: "creative-c_sample-20s.mp4",
    url: "https://download.samplelib.com/mp4/sample-20s.mp4",
    note: "Creative C — third group",
  },
];

function parseArgs(argv) {
  let outDir = path.join(repoRoot, "test", "fixtures", "sources");
  for (const arg of argv) {
    if (arg.startsWith("--out=")) {
      outDir = path.resolve(repoRoot, arg.slice("--out=".length));
    }
  }
  return { outDir };
}

const { outDir } = parseArgs(process.argv.slice(2));
fs.mkdirSync(outDir, { recursive: true });

for (const sample of SAMPLES) {
  const dest = path.join(outDir, sample.file);
  if (fs.existsSync(dest)) {
    console.log(`skip (exists): ${sample.file}`);
    continue;
  }

  console.log(`downloading ${sample.file} …`);
  console.log(`  ${sample.note}`);
  const res = await fetch(sample.url, {
    headers: {
      "User-Agent": "framekin-test-downloader/1.0",
    },
  });
  if (!res.ok) {
    console.error(`  failed: HTTP ${res.status}`);
    process.exit(1);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(dest, buf);
  console.log(`  saved ${(buf.length / 1024 / 1024).toFixed(1)} MB`);
}

console.log(`\nSources ready in ${path.relative(repoRoot, outDir)}/`);
console.log("\nNext:");
console.log("  pnpm test:videos:suite -- --upload test/fixtures/sources/*.mp4");
