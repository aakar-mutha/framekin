import type { Sharp } from "sharp";

import sharp from "sharp";

/**
 * Luma preprocess before perceptual hashing.
 * Removes exposure as a nuisance variable; does not loosen match gates.
 */
export type LumaPreprocessMode =
  | "minmax"
  | "percentile"
  | "equalize"
  | "equalize-blur";

/** Production default after 2026-08-02 fixture experiment — keep minmax. */
export const DEFAULT_LUMA_PREPROCESS: LumaPreprocessMode = "minmax";

let activeLumaPreprocess: LumaPreprocessMode = DEFAULT_LUMA_PREPROCESS;

/** Test / experiment hook — prefer {@link withLumaPreprocess} in callers. */
export function setLumaPreprocessMode(mode: LumaPreprocessMode): void {
  activeLumaPreprocess = mode;
}

export function getLumaPreprocessMode(): LumaPreprocessMode {
  return activeLumaPreprocess;
}

export async function withLumaPreprocess<T>(
  mode: LumaPreprocessMode,
  fn: () => Promise<T>,
): Promise<T> {
  const prev = activeLumaPreprocess;
  activeLumaPreprocess = mode;
  try {
    return await fn();
  } finally {
    activeLumaPreprocess = prev;
  }
}

/**
 * Grayscale + exposure-invariant stretch, ready for further sharp ops
 * (resize / raw). Uses the active {@link getLumaPreprocessMode}.
 */
export function applyLumaPreprocess(
  pipeline: Sharp,
  mode: LumaPreprocessMode = activeLumaPreprocess,
): Sharp {
  const gray = pipeline.grayscale();
  switch (mode) {
    case "minmax":
      return gray.normalize();
    case "percentile":
      return gray.normalise({ lower: 1, upper: 99 });
    case "equalize":
      // sharp has no equalize — applied in {@link equalizeGrayBuffer} after raw.
      return gray;
    case "equalize-blur":
      return gray;
    default: {
      const _exhaustive: never = mode;
      return _exhaustive;
    }
  }
}

/**
 * Full cover-resize path used by pHash / wHash / edge density.
 * Equalize modes run histogram equalization on the resized gray buffer.
 */
export async function preprocessCoverGray(
  image: Buffer,
  size: number,
  mode: LumaPreprocessMode = activeLumaPreprocess,
): Promise<Uint8Array> {
  if (mode === "equalize" || mode === "equalize-blur") {
    const { data, info } = await sharp(image)
      .grayscale()
      .resize(size, size, { fit: "cover", position: "centre" })
      .raw()
      .toBuffer({ resolveWithObject: true });

    let pixels = equalizeGrayBuffer(data, info.width * info.height);
    if (mode === "equalize-blur") {
      const blurred = await sharp(Buffer.from(pixels), {
        raw: { width: size, height: size, channels: 1 },
      })
        .blur(0.5)
        .raw()
        .toBuffer();
      pixels = new Uint8Array(blurred);
    }
    return pixels;
  }

  const { data } = await applyLumaPreprocess(sharp(image), mode)
    .resize(size, size, { fit: "cover", position: "centre" })
    .raw()
    .toBuffer({ resolveWithObject: true });
  return data;
}

/** Classic histogram equalization on an 8-bit grayscale buffer. */
export function equalizeGrayBuffer(
  data: Buffer | Uint8Array,
  length: number,
): Uint8Array {
  const hist = new Uint32Array(256);
  for (let i = 0; i < length; i++) {
    hist[data[i]]++;
  }

  const cdf = new Uint32Array(256);
  let sum = 0;
  let cdfMin = 0;
  for (let i = 0; i < 256; i++) {
    sum += hist[i];
    cdf[i] = sum;
    if (cdfMin === 0 && sum > 0) {
      cdfMin = sum;
    }
  }

  const out = new Uint8Array(length);
  const denom = Math.max(1, length - cdfMin);
  for (let i = 0; i < length; i++) {
    const v = data[i];
    out[i] = Math.round(((cdf[v] - cdfMin) / denom) * 255);
  }
  return out;
}
