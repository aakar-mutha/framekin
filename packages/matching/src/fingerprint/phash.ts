import type { DualHash } from "../shared/types";

import sharp from "sharp";

import { isCropSharp } from "./edge-density";
import { preprocessCoverGray } from "./preprocess";
import { computeWHashFromBuffer } from "./whash";

const DCT_SIZE = 64;
const HASH_SIZE = 16;

/** Separable Type-II DCT (O(n³)) — 64×64 naive 2D would be too slow at sample×crop scale. */
function dct1d(input: Float64Array, n: number, out: Float64Array): void {
  const factor = Math.PI / (2 * n);
  for (let u = 0; u < n; u++) {
    let sum = 0;
    for (let x = 0; x < n; x++) {
      sum += input[x] * Math.cos((2 * x + 1) * u * factor);
    }
    out[u] = sum;
  }
}

function dct2d(pixels: Float64Array, n: number): Float64Array {
  const rowOut = new Float64Array(n);
  const rowBuf = new Float64Array(n);
  const temp = new Float64Array(n * n);

  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      rowBuf[x] = pixels[y * n + x];
    }
    dct1d(rowBuf, n, rowOut);
    for (let u = 0; u < n; u++) {
      temp[y * n + u] = rowOut[u];
    }
  }

  const colBuf = new Float64Array(n);
  const colOut = new Float64Array(n);
  const out = new Float64Array(n * n);
  for (let u = 0; u < n; u++) {
    for (let y = 0; y < n; y++) {
      colBuf[y] = temp[y * n + u];
    }
    dct1d(colBuf, n, colOut);
    for (let v = 0; v < n; v++) {
      out[v * n + u] = colOut[v];
    }
  }
  return out;
}

function bitsToHex(bits: string): string {
  let hex = "";
  for (let i = 0; i < bits.length; i += 4) {
    hex += Number.parseInt(bits.slice(i, i + 4), 2).toString(16);
  }
  return hex;
}

/**
 * Perceptual hash: cover-center → 64×64 grayscale → DCT →
 * low-frequency 16×16 (excluding DC) → median bits → 256-bit hex (64 chars).
 *
 * 16×16 (vs classic 8×8) expands the feature space so unrelated videos
 * are far less likely to collide on structural layout alone.
 */
async function computeDctPHash(image: Buffer): Promise<string> {
  const data = await preprocessCoverGray(image, DCT_SIZE);

  const pixels = new Float64Array(DCT_SIZE * DCT_SIZE);
  for (let i = 0; i < pixels.length; i++) {
    pixels[i] = data[i];
  }

  const dct = dct2d(pixels, DCT_SIZE);

  const coeffs: number[] = [];
  for (let u = 0; u < HASH_SIZE; u++) {
    for (let v = 0; v < HASH_SIZE; v++) {
      if (u === 0 && v === 0) {
        continue;
      }
      coeffs.push(dct[u * DCT_SIZE + v]);
    }
  }

  const sorted = coeffs.toSorted((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];

  let bits = "";
  for (const coeff of coeffs) {
    bits += coeff >= median ? "1" : "0";
  }

  // 255 bits → pad to 256 for clean hex (64 chars)
  bits += "0";
  return bitsToHex(bits);
}

export async function computePHashFromBuffer(image: Buffer): Promise<string> {
  return computeDctPHash(image);
}

/** DCT + Haar wavelet hashes for one image region (cover-center, no stretch). */
export async function computeDualHash(image: Buffer): Promise<DualHash> {
  const [dct, whash, sharpOk] = await Promise.all([
    computeDctPHash(image),
    computeWHashFromBuffer(image),
    isCropSharp(image),
  ]);
  return { dct, whash, sharp: sharpOk };
}

/** Pixel rect used by multi-crop hashing and aligned SSIM verify. */
export type ImageRegion = {
  left: number;
  top: number;
  width: number;
  height: number;
};

/** Geometric center 50% box — same rect hashed as `centerCrop`. */
export function centerCropRegion(width: number, height: number): ImageRegion {
  const cropW = Math.max(1, Math.floor(width * 0.5));
  const cropH = Math.max(1, Math.floor(height * 0.5));
  return {
    left: Math.floor((width - cropW) / 2),
    top: Math.floor((height - cropH) / 2),
    width: cropW,
    height: cropH,
  };
}

/**
 * Thirds used as `regions[0..2]`:
 * wide → left / center vertical / right; tall → top / center / bottom.
 */
export function thirdRegions(
  width: number,
  height: number,
): [ImageRegion, ImageRegion, ImageRegion] {
  const isWide = width >= height;
  const center = centerCropRegion(width, height);
  const regionWidth = Math.max(1, Math.floor(width / 3));
  const regionHeight = Math.max(1, Math.floor(height / 3));
  if (isWide) {
    return [
      { left: 0, top: 0, width: regionWidth, height },
      { left: center.left, top: 0, width: center.width, height },
      {
        left: Math.max(0, width - regionWidth),
        top: 0,
        width: regionWidth,
        height,
      },
    ];
  }
  return [
    { left: 0, top: 0, width, height: regionHeight },
    { left: 0, top: center.top, width, height: center.height },
    {
      left: 0,
      top: Math.max(0, height - regionHeight),
      width,
      height: regionHeight,
    },
  ];
}

/**
 * Middle-third band used to ignore edge chrome (logos, captions, bugs).
 * Tall/square: full width × middle third height.
 * Wide: middle third width × full height.
 */
export function middleBandRegion(width: number, height: number): ImageRegion {
  const isWide = width > height;
  if (isWide) {
    const bandWidth = Math.max(1, Math.floor(width / 3));
    return {
      left: Math.floor((width - bandWidth) / 2),
      top: 0,
      width: bandWidth,
      height,
    };
  }
  const bandHeight = Math.max(1, Math.floor(height / 3));
  return {
    left: 0,
    top: Math.floor((height - bandHeight) / 2),
    width,
    height: bandHeight,
  };
}

/**
 * Portrait-shaped vertical windows on a wide frame (width ≈ 4/5 of height).
 * Swept across X so a 4:5/9:16 crop of landscape can match a strip that isn't
 * the geometric center third.
 */
export function portraitStripRegions(
  width: number,
  height: number,
  count = 5,
): ImageRegion[] {
  if (width <= height) {
    return [];
  }
  const stripW = Math.min(width, Math.max(1, Math.round((height * 4) / 5)));
  if (stripW >= width) {
    return [{ left: 0, top: 0, width, height }];
  }
  const maxLeft = width - stripW;
  const regions: ImageRegion[] = [];
  for (let i = 0; i < count; i++) {
    const left = count === 1 ? 0 : Math.round((maxLeft * i) / (count - 1));
    regions.push({ left, top: 0, width: stripW, height });
  }
  return regions;
}

/** Full-frame rect (identity crop). */
export function fullFrameRegion(width: number, height: number): ImageRegion {
  return {
    left: 0,
    top: 0,
    width: Math.max(1, width),
    height: Math.max(1, height),
  };
}

export type MultiCropHashes = {
  fullFrame: DualHash;
  centerCrop: DualHash;
  middleBand: DualHash;
  regions: [DualHash, DualHash, DualHash];
  verticalStrips: DualHash[];
};

export async function computeMultiCropHashes(
  image: Buffer,
): Promise<MultiCropHashes> {
  const metadata = await sharp(image).metadata();
  const width = metadata.width ?? 0;
  const height = metadata.height ?? 0;

  const center = centerCropRegion(width, height);
  const middleBand = middleBandRegion(width, height);
  const regions = thirdRegions(width, height);
  const stripRegions = portraitStripRegions(width, height, 5);

  const regionBuffers = await Promise.all(
    regions.map((region) => sharp(image).extract(region).toBuffer()),
  );
  const stripBuffers = await Promise.all(
    stripRegions.map((region) => sharp(image).extract(region).toBuffer()),
  );

  const [fullFrame, centerCrop, middleBandHash, ...rest] = await Promise.all([
    computeDualHash(image),
    computeDualHash(await sharp(image).extract(center).toBuffer()),
    computeDualHash(await sharp(image).extract(middleBand).toBuffer()),
    ...regionBuffers.map((buf) => computeDualHash(buf)),
    ...stripBuffers.map((buf) => computeDualHash(buf)),
  ]);

  const regionHashes = rest.slice(0, 3);
  const verticalStrips = rest.slice(3);

  return {
    fullFrame,
    centerCrop,
    middleBand: middleBandHash,
    regions: [regionHashes[0], regionHashes[1], regionHashes[2]] as [
      DualHash,
      DualHash,
      DualHash,
    ],
    verticalStrips,
  };
}
