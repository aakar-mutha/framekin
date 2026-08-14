import sharp from "sharp";

import { isCropSharp } from "./edge-density";

/**
 * Frames flatter than this grayscale std are treated as non-informative
 * (near-black, near-white, solid color). Their hashes collide across
 * unrelated videos — stolen from duplicate-finder’s LOW_ENTROPY_STD.
 * @see https://github.com/anilcloud-hub/duplicate-finder/blob/main/dedup/core/videos.py
 */
export const LOW_ENTROPY_STD = 12;

/**
 * True when the frame has enough spatial detail to trust in matching.
 * Requires both grayscale variance (catches black/flat) and Sobel edge
 * density on the center crop (catches blurry / soft-texture frames that
 * still have high variance).
 */
export async function isFrameInformative(image: Buffer): Promise<boolean> {
  try {
    const { data, info } = await sharp(image)
      .grayscale()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const n = info.width * info.height;
    if (n === 0) {
      return true;
    }

    let sum = 0;
    for (let i = 0; i < n; i++) {
      sum += data[i];
    }
    const mean = sum / n;

    let variance = 0;
    for (let i = 0; i < n; i++) {
      const d = data[i] - mean;
      variance += d * d;
    }
    const std = Math.sqrt(variance / n);
    if (std < LOW_ENTROPY_STD) {
      return false;
    }

    // Center crop edge density — blurry backgrounds pass std but lack edges.
    const width = info.width;
    const height = info.height;
    const cropW = Math.max(1, Math.floor(width * 0.5));
    const cropH = Math.max(1, Math.floor(height * 0.5));
    const left = Math.floor((width - cropW) / 2);
    const top = Math.floor((height - cropH) / 2);
    const center = await sharp(image)
      .extract({ left, top, width: cropW, height: cropH })
      .toBuffer();
    return isCropSharp(center);
  } catch {
    // If we can't tell, don't discard the frame.
    return true;
  }
}
