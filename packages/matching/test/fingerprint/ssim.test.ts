import sharp from "sharp";
import { describe, expect, it } from "vitest";

import {
  centerCropRegion,
  portraitStripRegions,
} from "../../src/fingerprint/phash";
import {
  ssimGrayscale,
  centerCropSsim,
  regionSsim,
} from "../../src/fingerprint/ssim";

describe("ssimGrayscale", () => {
  it("returns ~1 for identical buffers", () => {
    const a = new Float64Array(16);
    for (let i = 0; i < 16; i++) a[i] = i * 10;
    expect(ssimGrayscale(a, a, 4, 4)).toBeCloseTo(1, 5);
  });

  it("returns low score for unrelated patterns", () => {
    const a = new Float64Array(16);
    const b = new Float64Array(16);
    for (let i = 0; i < 16; i++) {
      a[i] = i % 2 === 0 ? 0 : 255;
      b[i] = 128;
    }
    expect(ssimGrayscale(a, b, 4, 4)).toBeLessThan(0.35);
  });
});

describe("centerCropSsim", () => {
  it("scores identical images highly", async () => {
    const image = await sharp({
      create: {
        width: 64,
        height: 64,
        channels: 3,
        background: { r: 40, g: 120, b: 200 },
      },
    })
      .jpeg()
      .toBuffer();
    expect(await centerCropSsim(image, image)).toBeGreaterThan(0.95);
  });
});

describe("regionSsim", () => {
  it("matches when comparing the same strip region to itself", async () => {
    const image = await sharp({
      create: {
        width: 320,
        height: 180,
        channels: 3,
        background: { r: 10, g: 10, b: 10 },
      },
    })
      .composite([
        {
          input: await sharp({
            create: {
              width: 80,
              height: 180,
              channels: 3,
              background: { r: 200, g: 80, b: 20 },
            },
          })
            .png()
            .toBuffer(),
          left: 40,
          top: 0,
        },
      ])
      .jpeg()
      .toBuffer();

    const strip = portraitStripRegions(320, 180, 5)[1];
    if (!strip) {
      throw new Error("expected a portrait strip");
    }
    const center = centerCropRegion(320, 180);
    const stripScore = await regionSsim(image, image, strip, strip);
    const centerScore = await regionSsim(image, image, center, center);
    expect(stripScore).toBeGreaterThan(0.95);
    expect(centerScore).toBeGreaterThan(0.95);
  });
});
