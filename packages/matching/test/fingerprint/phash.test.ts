import sharp from "sharp";
import { describe, expect, it } from "vitest";

import {
  computePHashFromBuffer,
  computeMultiCropHashes,
  middleBandRegion,
} from "../../src/fingerprint/phash";
import { computeWHashFromBuffer } from "../../src/fingerprint/whash";

async function solidImage(
  width: number,
  height: number,
  color: { r: number; g: number; b: number },
): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: color,
    },
  })
    .png()
    .toBuffer();
}

async function checkerboard(
  size: number,
  cell: number,
  light: number,
  dark: number,
): Promise<Buffer> {
  const pixels = Buffer.alloc(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const useLight = (Math.floor(x / cell) + Math.floor(y / cell)) % 2 === 0;
      pixels[y * size + x] = useLight ? light : dark;
    }
  }
  return sharp(pixels, { raw: { width: size, height: size, channels: 1 } })
    .png()
    .toBuffer();
}

function hammingHex(a: string, b: string): number {
  const len = Math.max(a.length, b.length);
  let bits = 0;
  for (let i = 0; i < len; i++) {
    const ca = Number.parseInt(a[i] ?? "0", 16);
    const cb = Number.parseInt(b[i] ?? "0", 16);
    const xor = (Number.isNaN(ca) ? 0 : ca) ^ (Number.isNaN(cb) ? 0 : cb);
    for (let bit = 0; bit < 4; bit++) {
      if ((xor >> bit) & 1) bits++;
    }
  }
  return bits;
}

describe("computePHashFromBuffer", () => {
  it("returns deterministic hex hash for same image", async () => {
    const image = await solidImage(64, 64, { r: 120, g: 80, b: 40 });
    const a = await computePHashFromBuffer(image);
    const b = await computePHashFromBuffer(image);
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it("returns different hashes for different images", async () => {
    const a = await computePHashFromBuffer(await checkerboard(64, 8, 30, 200));
    const b = await computePHashFromBuffer(await checkerboard(64, 8, 200, 30));
    expect(a).not.toBe(b);
  });

  it("stays similar when the same square subject is letterboxed vs cropped", async () => {
    const subject = await checkerboard(128, 16, 40, 210);
    const square = subject;
    const tallPadded = await sharp({
      create: {
        width: 72,
        height: 128,
        channels: 3,
        background: { r: 0, g: 0, b: 0 },
      },
    })
      .composite([
        {
          input: await sharp(subject)
            .resize(72, 72, { fit: "fill" })
            .png()
            .toBuffer(),
          top: 28,
          left: 0,
        },
      ])
      .png()
      .toBuffer();
    const hashSquare = await computePHashFromBuffer(square);
    const hashTall = await computePHashFromBuffer(tallPadded);
    // Letterbox adds black bars — Hamming rises; still closer than unrelated (~0.5).
    expect(hammingHex(hashSquare, hashTall) / 256).toBeLessThan(0.5);
  });

  it("stays similar under mild brightness change", async () => {
    const base = await checkerboard(128, 16, 40, 210);
    const brighter = await sharp(base)
      .modulate({ brightness: 1.15 })
      .png()
      .toBuffer();
    const hashA = await computePHashFromBuffer(base);
    const hashB = await computePHashFromBuffer(brighter);
    expect(hammingHex(hashA, hashB) / 256).toBeLessThan(0.4);
  });
});

describe("computeWHashFromBuffer", () => {
  it("returns deterministic hex hash", async () => {
    const image = await checkerboard(64, 8, 30, 200);
    const a = await computeWHashFromBuffer(image);
    const b = await computeWHashFromBuffer(image);
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it("differs for inverted patterns", async () => {
    const a = await computeWHashFromBuffer(await checkerboard(64, 8, 30, 200));
    const b = await computeWHashFromBuffer(await checkerboard(64, 8, 200, 30));
    expect(a).not.toBe(b);
  });
});

describe("computeMultiCropHashes", () => {
  it("returns dual DCT+wHash for full, center, middle-band, and regions", async () => {
    const image = await solidImage(300, 400, { r: 100, g: 150, b: 200 });
    const result = await computeMultiCropHashes(image);
    expect(result.fullFrame.dct).toMatch(/^[0-9a-f]{64}$/);
    expect(result.fullFrame.whash).toMatch(/^[0-9a-f]{64}$/);
    expect(result.centerCrop.dct).toMatch(/^[0-9a-f]{64}$/);
    expect(result.middleBand.whash).toMatch(/^[0-9a-f]{64}$/);
    expect(result.regions).toHaveLength(3);
    expect(result.verticalStrips).toEqual([]);
  });

  it("stores portrait-shaped vertical strips on wide frames", async () => {
    const image = await solidImage(1280, 720, { r: 100, g: 150, b: 200 });
    const result = await computeMultiCropHashes(image);
    expect(result.verticalStrips).toHaveLength(5);
    expect(result.verticalStrips[0].dct).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("middleBandRegion", () => {
  it("uses middle third height for tall frames", () => {
    expect(middleBandRegion(1080, 1920)).toEqual({
      left: 0,
      top: 640,
      width: 1080,
      height: 640,
    });
  });

  it("uses middle third width for wide frames", () => {
    expect(middleBandRegion(1920, 1080)).toEqual({
      left: 640,
      top: 0,
      width: 640,
      height: 1080,
    });
  });
});
