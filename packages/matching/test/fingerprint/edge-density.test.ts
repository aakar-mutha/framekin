import sharp from "sharp";
import { describe, expect, it } from "vitest";

import {
  edgeDensity,
  isCropSharp,
  MIN_EDGE_DENSITY,
} from "../../src/fingerprint/edge-density";

describe("edgeDensity", () => {
  it("is low for soft flat-ish noise without structure", async () => {
    // High variance possible but few sharp edges after blur.
    const raw = Buffer.alloc(64 * 64 * 3);
    for (let i = 0; i < raw.length; i++) {
      raw[i] = 100 + (i % 7);
    }
    const soft = await sharp(raw, {
      raw: { width: 64, height: 64, channels: 3 },
    })
      .blur(8)
      .jpeg()
      .toBuffer();
    expect(await edgeDensity(soft)).toBeLessThan(MIN_EDGE_DENSITY);
    expect(await isCropSharp(soft)).toBe(false);
  });

  it("is high for a sharp checkerboard", async () => {
    const size = 64;
    const raw = Buffer.alloc(size * size * 3);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const v = (Math.floor(x / 4) + Math.floor(y / 4)) % 2 === 0 ? 0 : 255;
        const i = (y * size + x) * 3;
        raw[i] = v;
        raw[i + 1] = v;
        raw[i + 2] = v;
      }
    }
    const board = await sharp(raw, {
      raw: { width: size, height: size, channels: 3 },
    })
      .jpeg()
      .toBuffer();
    expect(await edgeDensity(board)).toBeGreaterThanOrEqual(MIN_EDGE_DENSITY);
    expect(await isCropSharp(board)).toBe(true);
  });
});
