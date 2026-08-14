import type { ImageRegion } from "./phash";

import sharp from "sharp";

import { centerCropRegion } from "./phash";

const SSIM_SIZE = 64;
const C1 = (0.01 * 255) ** 2;
const C2 = (0.03 * 255) ** 2;

/**
 * Structural Similarity on cover-aligned grayscale crops.
 * Used only as a post-hash verify gate — not the primary match signal.
 *
 * Prefer {@link regionSsim} with the same crop geometry hashing used;
 * {@link centerCropSsim} remains for same-orientation / tests.
 */
export async function centerCropSsim(
  imageA: Buffer,
  imageB: Buffer,
): Promise<number> {
  const [metaA, metaB] = await Promise.all([
    sharp(imageA).metadata(),
    sharp(imageB).metadata(),
  ]);
  return regionSsim(
    imageA,
    imageB,
    centerCropRegion(metaA.width ?? 0, metaA.height ?? 0),
    centerCropRegion(metaB.width ?? 0, metaB.height ?? 0),
  );
}

/**
 * SSIM on explicit pixel regions (must match multi-crop hash geometry).
 * Both regions are cover-resized to {@link SSIM_SIZE} grayscale before compare.
 */
export async function regionSsim(
  imageA: Buffer,
  imageB: Buffer,
  regionA: ImageRegion,
  regionB: ImageRegion,
): Promise<number> {
  const [a, b] = await Promise.all([
    toRegionGray(imageA, regionA),
    toRegionGray(imageB, regionB),
  ]);
  return ssimGrayscale(a, b, SSIM_SIZE, SSIM_SIZE);
}

async function toRegionGray(
  image: Buffer,
  region: ImageRegion,
): Promise<Float64Array> {
  const meta = await sharp(image).metadata();
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  const left = Math.max(0, Math.min(region.left, Math.max(0, width - 1)));
  const top = Math.max(0, Math.min(region.top, Math.max(0, height - 1)));
  const cropW = Math.max(1, Math.min(region.width, width - left));
  const cropH = Math.max(1, Math.min(region.height, height - top));

  const { data } = await sharp(image)
    .extract({ left, top, width: cropW, height: cropH })
    .grayscale()
    .normalize()
    .resize(SSIM_SIZE, SSIM_SIZE, { fit: "cover", position: "centre" })
    .raw()
    .toBuffer({ resolveWithObject: true });

  const out = new Float64Array(SSIM_SIZE * SSIM_SIZE);
  for (let i = 0; i < out.length; i++) {
    out[i] = data[i];
  }
  return out;
}

/** Classic SSIM over the full window (no sliding windows). */
export function ssimGrayscale(
  a: Float64Array,
  b: Float64Array,
  width: number,
  height: number,
): number {
  const n = width * height;
  if (n === 0 || a.length < n || b.length < n) {
    return 0;
  }

  let sumA = 0;
  let sumB = 0;
  for (let i = 0; i < n; i++) {
    sumA += a[i];
    sumB += b[i];
  }
  const meanA = sumA / n;
  const meanB = sumB / n;

  let varA = 0;
  let varB = 0;
  let cov = 0;
  for (let i = 0; i < n; i++) {
    const da = a[i] - meanA;
    const db = b[i] - meanB;
    varA += da * da;
    varB += db * db;
    cov += da * db;
  }
  varA /= n;
  varB /= n;
  cov /= n;

  const numerator = (2 * meanA * meanB + C1) * (2 * cov + C2);
  const denominator = (meanA * meanA + meanB * meanB + C1) * (varA + varB + C2);
  if (denominator === 0) {
    return 1;
  }
  return numerator / denominator;
}
