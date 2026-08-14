import { preprocessCoverGray } from "./preprocess";
import { countStrongSobelEdges } from "./sobel";

/**
 * Minimum fraction of Sobel-strong pixels for a crop to be trusted.
 * High grayscale variance alone is not enough — soft blur / repeating
 * texture can still collide across unrelated creatives.
 */
export const MIN_EDGE_DENSITY = 0.02;

/** Pixel magnitude above this counts as an "edge" after Sobel. */
export const SOBEL_MAGNITUDE_THRESHOLD = 30;

/**
 * Fraction of pixels with Sobel magnitude ≥ threshold on a downscaled
 * grayscale cover crop. Returns 0 on empty / unreadable images.
 */
export async function edgeDensity(
  image: Buffer,
  options: { size?: number; magnitudeThreshold?: number } = {},
): Promise<number> {
  const size = options.size ?? 64;
  const magnitudeThreshold =
    options.magnitudeThreshold ?? SOBEL_MAGNITUDE_THRESHOLD;

  try {
    const data = await preprocessCoverGray(image, size);

    const w = size;
    const h = size;
    if (w < 3 || h < 3) {
      return 0;
    }

    const { strong, counted } = countStrongSobelEdges(
      data,
      w,
      h,
      magnitudeThreshold,
    );
    return counted === 0 ? 0 : strong / counted;
  } catch {
    // If we can't tell, don't discard — same posture as entropy.
    return 1;
  }
}

export async function isCropSharp(image: Buffer): Promise<boolean> {
  return (await edgeDensity(image)) + Number.EPSILON >= MIN_EDGE_DENSITY;
}
