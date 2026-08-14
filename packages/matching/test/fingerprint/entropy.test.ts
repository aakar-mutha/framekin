import sharp from "sharp";
import { describe, expect, it } from "vitest";

import {
  isFrameInformative,
  LOW_ENTROPY_STD,
} from "../../src/fingerprint/entropy";

describe("isFrameInformative", () => {
  it("rejects near-black frames", async () => {
    const black = await sharp({
      create: {
        width: 64,
        height: 64,
        channels: 3,
        background: { r: 0, g: 0, b: 0 },
      },
    })
      .jpeg()
      .toBuffer();
    expect(await isFrameInformative(black)).toBe(false);
  });

  it("rejects flat solid-color frames", async () => {
    const flat = await sharp({
      create: {
        width: 64,
        height: 64,
        channels: 3,
        background: { r: 128, g: 128, b: 128 },
      },
    })
      .jpeg()
      .toBuffer();
    expect(await isFrameInformative(flat)).toBe(false);
  });

  it("accepts frames with real detail", async () => {
    // Checkerboard has high grayscale std.
    const size = 64;
    const raw = Buffer.alloc(size * size * 3);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const v = (x + y) % 2 === 0 ? 0 : 255;
        const i = (y * size + x) * 3;
        raw[i] = v;
        raw[i + 1] = v;
        raw[i + 2] = v;
      }
    }
    const detailed = await sharp(raw, {
      raw: { width: size, height: size, channels: 3 },
    })
      .jpeg()
      .toBuffer();
    expect(await isFrameInformative(detailed)).toBe(true);
  });

  it("exports the duplicate-finder threshold", () => {
    expect(LOW_ENTROPY_STD).toBe(12);
  });
});
