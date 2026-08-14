import type { RatioBucket } from "@framekin/matching";

import { classifyVideoGeometry } from "@framekin/matching";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { runFfprobe } from "./ffprobe";

export type ProbeGeometryResult = {
  width: number;
  height: number;
  rotation: number;
  sarNum: number;
  sarDen: number;
  displayAspectRatio: number;
  aspectRatio: string;
  ratioBucket: RatioBucket;
  durationMs: number;
  status: "ready" | "other" | "processing";
};

export async function probeVideoBytes(
  bytes: Buffer,
): Promise<ProbeGeometryResult> {
  const tempDir = await mkdtemp(join(tmpdir(), "framekin-probe-"));
  const filePath = join(tempDir, "video.mp4");

  try {
    await writeFile(filePath, bytes);
    const probe = await runFfprobe(filePath);
    const geometry = classifyVideoGeometry({
      width: probe.width,
      height: probe.height,
      rotation: probe.rotation,
      sarNum: probe.sarNum,
      sarDen: probe.sarDen,
    });

    return {
      width: probe.width,
      height: probe.height,
      rotation: probe.rotation,
      sarNum: probe.sarNum,
      sarDen: probe.sarDen,
      displayAspectRatio: geometry.displayAspectRatio,
      aspectRatio: geometry.aspectRatio,
      ratioBucket: geometry.ratioBucket,
      durationMs: probe.durationMs,
      status: geometry.status === "other" ? "other" : "processing",
    };
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}
