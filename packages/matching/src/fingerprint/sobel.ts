/**
 * Shared 3×3 Sobel kernel over 8-bit grayscale planes. Callers pass their own
 * magnitude threshold — edge density and crop-embed edge XOR want different
 * sensitivities over the same operator.
 */

export type SobelEdgeCounts = {
  /** Interior pixels whose gradient magnitude reached the threshold. */
  strong: number;
  /** Interior pixels examined (border pixels are skipped). */
  counted: number;
};

function magnitudeAt(gray: Buffer | Uint8Array, w: number, i: number): number {
  const tl = gray[i - w - 1];
  const tc = gray[i - w];
  const tr = gray[i - w + 1];
  const ml = gray[i - 1];
  const mr = gray[i + 1];
  const bl = gray[i + w - 1];
  const bc = gray[i + w];
  const br = gray[i + w + 1];
  const gx = -tl + tr - 2 * ml + 2 * mr - bl + br;
  const gy = -tl - 2 * tc - tr + bl + 2 * bc + br;
  return Math.sqrt(gx * gx + gy * gy);
}

/**
 * One byte per pixel: 1 where the Sobel magnitude reached `threshold`.
 * The one-pixel border stays 0 since the kernel needs all eight neighbours.
 */
export function sobelMagnitudeBits(
  gray: Buffer | Uint8Array,
  w: number,
  h: number,
  threshold: number,
  out: Uint8Array = new Uint8Array(w * h),
): Uint8Array {
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      out[i] = magnitudeAt(gray, w, i) >= threshold ? 1 : 0;
    }
  }
  return out;
}

/** Same sweep as `sobelMagnitudeBits` but without materializing the bitmap. */
export function countStrongSobelEdges(
  gray: Buffer | Uint8Array,
  w: number,
  h: number,
  threshold: number,
): SobelEdgeCounts {
  let strong = 0;
  let counted = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      counted++;
      if (magnitudeAt(gray, w, y * w + x) >= threshold) {
        strong++;
      }
    }
  }
  return { strong, counted };
}
