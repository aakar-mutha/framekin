import fs from "node:fs";
import path from "node:path";

import { expandCliGlobs } from "./_expand-globs.mjs";

const files = await expandCliGlobs(process.argv.slice(2), {
  label: "upload file",
});
if (files.length === 0) {
  console.error("usage: node scripts/_smoke-upload.mjs <mp4>...");
  process.exit(1);
}

const form = new FormData();
for (const filePath of files) {
  const buf = fs.readFileSync(filePath);
  const name = path.basename(filePath);
  form.append("files", new Blob([buf], { type: "video/mp4" }), name);
}

const url = process.env.UPLOAD_URL ?? "http://localhost:8080/upload";
console.log(`POST ${url} (${files.length} file(s))`);

const controller = new AbortController();
const timer = setTimeout(() => controller.abort(), 120_000);

try {
  const res = await fetch(url, {
    method: "POST",
    body: form,
    signal: controller.signal,
  });
  const text = await res.text();
  console.log(`HTTP ${res.status}`);
  console.log(text.slice(0, 2000));
  process.exit(res.ok ? 0 : 1);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
} finally {
  clearTimeout(timer);
}
