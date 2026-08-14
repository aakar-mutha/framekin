import type { AnalyzeVideoInput, AnalyzeVideoResult } from "@framekin/matching";

import { FINGERPRINT_VERSION, SAMPLE_COUNT } from "@framekin/matching";
import { describe, expect, it } from "vitest";

// Type-level contract test: MediaAnalyzer I/O stays aligned
describe("MediaAnalyzer contract", () => {
  it("accepts AnalyzeVideoInput shape", () => {
    const input: AnalyzeVideoInput = {
      videoId: "12345678",
      contentHash: "abc123",
      blobPathname: "videos/abc.mp4",
      blobUrl: "https://example.com/videos/abc.mp4",
      fingerprintVersion: FINGERPRINT_VERSION,
      sampleCount: SAMPLE_COUNT,
    };
    expect(input.sampleCount).toBe(24);
  });

  it("accepts reuse inputs with known geometry", () => {
    const input: AnalyzeVideoInput = {
      videoId: "12345678",
      contentHash: "abc123",
      blobPathname: "videos/abc.mp4",
      blobUrl: "https://example.com/videos/abc.mp4",
      fingerprintVersion: FINGERPRINT_VERSION,
      sampleCount: SAMPLE_COUNT,
      existingFrames: [
        { sampleIndex: 0, tMs: 1000, blobPathname: "frames/abc123/0.jpg" },
      ],
      knownGeometry: {
        width: 1080,
        height: 1920,
        rotation: 0,
        sarNum: 1,
        sarDen: 1,
        durationMs: 30_000,
      },
    };
    expect(input.knownGeometry?.width).toBe(1080);
  });

  it("accepts AnalyzeVideoResult shape", () => {
    const result: AnalyzeVideoResult = {
      videoId: "12345678",
      status: "ready",
      samples: [
        {
          tMs: 1000,
          informative: true,
          fullFrame: { dct: "a", whash: "b", sharp: true },
          centerCrop: { dct: "c", whash: "d", sharp: true },
          middleBand: { dct: "e", whash: "f", sharp: true },
          regions: [
            { dct: "1", whash: "2", sharp: true },
            { dct: "3", whash: "4", sharp: true },
            { dct: "5", whash: "6", sharp: true },
          ],
          verticalStrips: [],
        },
      ],
      frames: [
        {
          sampleIndex: 0,
          tMs: 1000,
          blobPathname: "frames/abc123/0.jpg",
        },
      ],
    };
    expect(result.status).toBe("ready");
  });
});
