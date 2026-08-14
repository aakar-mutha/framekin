import sharp from "sharp";
import { describe, expect, it } from "vitest";

import {
  cropEmbedScore,
  fuseCropEmbed,
} from "../../src/fingerprint/crop-embed";

async function solid(
  width: number,
  height: number,
  color: { r: number; g: number; b: number },
): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 3, background: color },
  })
    .jpeg()
    .toBuffer();
}

describe("cropEmbedScore", () => {
  it("scores a vertical crop of a wide image very high", async () => {
    // Textured wide canvas; tall is an exact vertical slice.
    const wideRaw = Buffer.alloc(200 * 100 * 3);
    for (let y = 0; y < 100; y++) {
      for (let x = 0; x < 200; x++) {
        const i = (y * 200 + x) * 3;
        const v = (x * 3 + y * 5) % 255;
        wideRaw[i] = v;
        wideRaw[i + 1] = (v * 2) % 255;
        wideRaw[i + 2] = (255 - v) % 255;
      }
    }
    const wide = await sharp(wideRaw, {
      raw: { width: 200, height: 100, channels: 3 },
    })
      .png()
      .toBuffer();

    const tall = await sharp(wide)
      .extract({ left: 120, top: 0, width: 60, height: 100 })
      .png()
      .toBuffer();

    const result = await cropEmbedScore(wide, tall);
    expect(result.nccRaw).toBeGreaterThan(0.9);
    expect(fuseCropEmbed(result)).toBeGreaterThan(0.85);
  });

  it("scores unrelated solid frames low on NCC", async () => {
    const wide = await solid(200, 100, { r: 10, g: 120, b: 200 });
    const tall = await solid(60, 100, { r: 200, g: 20, b: 20 });
    const result = await cropEmbedScore(wide, tall);
    expect(result.nccRaw).toBeLessThan(0.5);
  });
});
