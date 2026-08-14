import sharp from "sharp";

import { sobelMagnitudeBits } from "./sobel";

/**
 * Edge XOR compares two independently normalized crops, so it wants a stricter
 * gradient than the edge-density sharpness gate to avoid agreeing on noise.
 */
const EDGE_XOR_MAGNITUDE_THRESHOLD = 40;

export type CropEmbedResult = {
  /** Best normalized cross-correlation mapped to [0, 1]. */
  nccScore: number;
  /** Peak raw NCC in [-1, 1]. */
  nccRaw: number;
  /** Edge-map agreement after XOR at best offset (1 = identical edges). */
  edgeXorScore: number;
  offsetX: number;
  scale: number;
  wideSize: { width: number; height: number };
  tallSize: { width: number; height: number };
};

/**
 * Sliding NCC + Sobel edge-XOR: one frame as a crop of the other (any aspect).
 * Used only as a negative early-reject in matching — never creates or rescues
 * a match (hash hard gates + SSIM remain the sole accept path).
 */
export async function cropEmbedScore(
  imageA: Buffer,
  imageB: Buffer,
  options: { maxHeight?: number; scales?: number[] } = {},
): Promise<CropEmbedResult> {
  const maxHeight = options.maxHeight ?? 160;
  const scales = options.scales ?? [0.85, 0.92, 1.0, 1.08, 1.15];

  const metaA = await sharp(imageA).metadata();
  const metaB = await sharp(imageB).metadata();
  let aW = metaA.width ?? 0;
  let aH = metaA.height ?? 0;
  let bW = metaB.width ?? 0;
  let bH = metaB.height ?? 0;
  if (aW === 0 || aH === 0 || bW === 0 || bH === 0) {
    return emptyResult();
  }

  // Wider aspect = parent; taller aspect = crop template.
  let wideBuf = imageA;
  let tallBuf = imageB;
  let wideW = aW;
  let wideH = aH;
  let tallW = bW;
  let tallH = bH;
  if (aW / aH < bW / bH) {
    wideBuf = imageB;
    tallBuf = imageA;
    wideW = bW;
    wideH = bH;
    tallW = aW;
    tallH = aH;
  }

  const targetH = Math.min(maxHeight, wideH);
  const wideScaledW = Math.max(1, Math.round((wideW / wideH) * targetH));

  const { data: wideData } = await sharp(wideBuf)
    .grayscale()
    .normalize()
    .resize(wideScaledW, targetH, { fit: "fill" })
    .raw()
    .toBuffer({ resolveWithObject: true });

  let best: CropEmbedResult = {
    ...emptyResult(),
    wideSize: { width: wideScaledW, height: targetH },
  };

  const baseTallW = (tallW / tallH) * targetH;

  for (const scale of scales) {
    const tallScaledW = Math.max(1, Math.round(baseTallW * scale));
    if (tallScaledW >= wideScaledW) {
      continue;
    }

    const { data: tallData } = await sharp(tallBuf)
      .grayscale()
      .normalize()
      .resize(tallScaledW, targetH, { fit: "fill" })
      .raw()
      .toBuffer({ resolveWithObject: true });

    const search = slideNccX(
      wideData,
      wideScaledW,
      targetH,
      tallData,
      tallScaledW,
      targetH,
    );

    if (search.nccRaw > best.nccRaw) {
      const edgeXorScore = edgeXorAgreement(
        wideData,
        wideScaledW,
        targetH,
        tallData,
        tallScaledW,
        targetH,
        search.offsetX,
      );
      best = {
        nccScore: (search.nccRaw + 1) / 2,
        nccRaw: search.nccRaw,
        edgeXorScore,
        offsetX: search.offsetX,
        scale,
        wideSize: { width: wideScaledW, height: targetH },
        tallSize: { width: tallScaledW, height: targetH },
      };
    }
  }

  return best;
}

function emptyResult(): CropEmbedResult {
  return {
    nccScore: 0,
    nccRaw: -1,
    edgeXorScore: 0,
    offsetX: 0,
    scale: 1,
    wideSize: { width: 0, height: 0 },
    tallSize: { width: 0, height: 0 },
  };
}

function slideNccX(
  wide: Buffer,
  wideW: number,
  wideH: number,
  tall: Buffer,
  tallW: number,
  tallH: number,
): { nccRaw: number; offsetX: number } {
  const n = tallW * tallH;
  if (n === 0 || tallW > wideW || tallH !== wideH) {
    return { nccRaw: -1, offsetX: 0 };
  }

  let sumT = 0;
  for (let i = 0; i < n; i++) sumT += tall[i];
  const meanT = sumT / n;
  let varT = 0;
  for (let i = 0; i < n; i++) {
    const d = tall[i] - meanT;
    varT += d * d;
  }
  const stdT = Math.sqrt(varT);
  if (stdT < 1e-6) {
    return { nccRaw: -1, offsetX: 0 };
  }

  let bestRaw = -1;
  let bestX = 0;
  const maxX = wideW - tallW;

  for (let x = 0; x <= maxX; x++) {
    let sumW = 0;
    let sumWW = 0;
    let sumTW = 0;
    for (let y = 0; y < tallH; y++) {
      const wideRow = y * wideW + x;
      const tallRow = y * tallW;
      for (let col = 0; col < tallW; col++) {
        const wv = wide[wideRow + col];
        const tv = tall[tallRow + col];
        sumW += wv;
        sumWW += wv * wv;
        sumTW += (tv - meanT) * wv;
      }
    }
    const varW = sumWW - (sumW * sumW) / n;
    const stdW = Math.sqrt(Math.max(0, varW));
    if (stdW < 1e-6) {
      continue;
    }
    const ncc = sumTW / (stdT * stdW);
    if (ncc > bestRaw) {
      bestRaw = ncc;
      bestX = x;
    }
  }

  return { nccRaw: bestRaw, offsetX: bestX };
}

function edgeXorAgreement(
  wide: Buffer,
  wideW: number,
  wideH: number,
  tall: Buffer,
  tallW: number,
  tallH: number,
  offsetX: number,
): number {
  const wideEdges = sobelMagnitudeBits(
    wide,
    wideW,
    wideH,
    EDGE_XOR_MAGNITUDE_THRESHOLD,
  );
  const tallEdges = sobelMagnitudeBits(
    tall,
    tallW,
    tallH,
    EDGE_XOR_MAGNITUDE_THRESHOLD,
  );
  let agree = 0;
  let n = 0;
  for (let y = 1; y < tallH - 1; y++) {
    for (let x = 1; x < tallW - 1; x++) {
      const wi = y * wideW + (offsetX + x);
      const ti = y * tallW + x;
      if (wideEdges[wi] === tallEdges[ti]) {
        agree++;
      }
      n++;
    }
  }
  return n === 0 ? 0 : agree / n;
}

/** Combine NCC + edge XOR into one [0,1] score (mean of samples at call site). */
export function fuseCropEmbed(result: CropEmbedResult): number {
  return result.nccScore * 0.7 + result.edgeXorScore * 0.3;
}

export type CropEmbedMeanResult = {
  mean: number;
  n: number;
};

/**
 * Mean crop-embed across JPEG pairs (same sample indexes). Returns mean=0, n=0
 * when nothing could be scored.
 */
export async function meanCropEmbedFromJpegs(
  pairs: Array<[Buffer, Buffer]>,
): Promise<CropEmbedMeanResult> {
  if (pairs.length === 0) {
    return { mean: 0, n: 0 };
  }
  const scores: number[] = [];
  for (const [a, b] of pairs) {
    const embed = await cropEmbedScore(a, b);
    scores.push(fuseCropEmbed(embed));
  }
  return {
    mean: scores.reduce((sum, s) => sum + s, 0) / scores.length,
    n: scores.length,
  };
}
