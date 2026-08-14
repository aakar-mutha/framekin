/**
 * Verify matcher results against test/fixtures/generated/manifest.json
 *
 * Usage (API must be running):
 *   node scripts/verify-test-matrix.mjs
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

const apiUrl = (process.env.API_URL ?? "http://localhost:8080").replace(
  /\/$/,
  "",
);
const manifestPath =
  process.env.MANIFEST ??
  path.join(repoRoot, "test", "fixtures", "generated", "manifest.json");

if (!fs.existsSync(manifestPath)) {
  console.error(`No manifest at ${manifestPath}`);
  console.error("Run: pnpm test:videos:suite");
  process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

const [groupsRes, videosRes] = await Promise.all([
  fetch(`${apiUrl}/groups`),
  fetch(`${apiUrl}/videos`),
]);

if (!groupsRes.ok) {
  console.error(`groups list failed: HTTP ${groupsRes.status}`);
  process.exit(1);
}
if (!videosRes.ok) {
  console.error(`videos list failed: HTTP ${videosRes.status}`);
  process.exit(1);
}

const payload = await groupsRes.json();
const videos = await videosRes.json();

if (!payload?.groups || !Array.isArray(videos)) {
  console.error("Could not parse /groups or /videos — is the API running?");
  console.error(JSON.stringify({ groups: payload, videos }).slice(0, 500));
  process.exit(1);
}

const videosByFilename = new Map(videos.map((v) => [v.filename, v]));

const filenameToGroup = new Map();
for (const group of payload.groups) {
  for (const member of group.members) {
    filenameToGroup.set(member.filename, {
      groupId: group.group_id,
      memberCount: group.members.length,
    });
  }
}

const apiGroupByManifestGroup = new Map();
let pass = 0;
let fail = 0;
const failures = [];

for (const entry of manifest) {
  const api = filenameToGroup.get(entry.file);

  if (!api) {
    if (entry.expected === "shelf-other") {
      const listed = videosByFilename.get(entry.file);
      const onShelf = payload.shelf.some((v) => v.filename === entry.file);
      if (
        listed &&
        listed.ratio_bucket === "Other" &&
        (onShelf || listed.status === "other")
      ) {
        pass++;
        console.log(`✓ ${entry.file} → /videos Other (+ shelf)`);
      } else {
        fail++;
        failures.push(`${entry.file}: expected Other on /videos`);
        console.log(`✗ ${entry.file} → not Other on /videos`);
      }
    } else {
      fail++;
      failures.push(`${entry.file}: not in groups (still processing?)`);
      console.log(`✗ ${entry.file} → missing (processing?)`);
    }
    continue;
  }

  if (entry.expected === "shelf-other") {
    fail++;
    failures.push(`${entry.file}: should be Other, but matched`);
    console.log(`✗ ${entry.file} → matched (should be Other)`);
    continue;
  }

  if (!apiGroupByManifestGroup.has(entry.group)) {
    apiGroupByManifestGroup.set(entry.group, api.groupId);
  }

  const expectedApiGroup = apiGroupByManifestGroup.get(entry.group);
  if (api.groupId === expectedApiGroup) {
    pass++;
    console.log(
      `✓ ${entry.file} → group ${entry.group} (${api.memberCount} variants)`,
    );
  } else {
    fail++;
    failures.push(
      `${entry.file}: wrong API group for manifest group ${entry.group}`,
    );
    console.log(`✗ ${entry.file} → wrong group`);
  }
}

if (apiGroupByManifestGroup.size > 1) {
  const unique = new Set(apiGroupByManifestGroup.values());
  if (unique.size === apiGroupByManifestGroup.size) {
    console.log(
      `\n✓ ${apiGroupByManifestGroup.size} creatives stay separate (negatives OK)`,
    );
    pass++;
  } else {
    fail++;
    failures.push("Different manifest groups collapsed into one API group");
    console.log("\n✗ Negative controls leaked into same group");
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
if (failures.length) {
  for (const f of failures) {
    console.log(`  - ${f}`);
  }
  process.exit(1);
}
