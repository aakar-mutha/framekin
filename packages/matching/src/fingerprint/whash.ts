import { preprocessCoverGray } from "./preprocess";

const WHASH_SIZE = 16;
/** Intermediate square before Haar levels down to WHASH_SIZE. */
const WHASH_INPUT = 64;

function bitsToHex(bits: string): string {
  let hex = "";
  for (let i = 0; i < bits.length; i += 4) {
    hex += Number.parseInt(bits.slice(i, i + 4), 2).toString(16);
  }
  return hex;
}

/** One level of 1D Haar (even length). Returns approximation then detail. */
function haar1d(row: Float64Array): Float64Array {
  const half = row.length >> 1;
  const out = new Float64Array(row.length);
  for (let i = 0; i < half; i++) {
    const a = row[i * 2];
    const b = row[i * 2 + 1];
    out[i] = (a + b) / 2;
    out[half + i] = (a - b) / 2;
  }
  return out;
}

/** In-place 2D Haar on an n×n buffer (n power of 2): rows then columns. */
function haar2dLevel(pixels: Float64Array, n: number): void {
  const row = new Float64Array(n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      row[x] = pixels[y * n + x];
    }
    const transformed = haar1d(row);
    for (let x = 0; x < n; x++) {
      pixels[y * n + x] = transformed[x];
    }
  }
  const col = new Float64Array(n);
  for (let x = 0; x < n; x++) {
    for (let y = 0; y < n; y++) {
      col[y] = pixels[y * n + x];
    }
    const transformed = haar1d(col);
    for (let y = 0; y < n; y++) {
      pixels[y * n + x] = transformed[y];
    }
  }
}

/**
 * Wavelet (Haar) perceptual hash — inspired by imagehash / videohash's wHash leg.
 * Cover-center to 64×64, Haar DWT, LL 16×16 median bits → 256-bit hex.
 * Often stabler under soft blur/overlays than DCT alone.
 */
export async function computeWHashFromBuffer(image: Buffer): Promise<string> {
  const data = await preprocessCoverGray(image, WHASH_INPUT);

  const pixels = new Float64Array(WHASH_INPUT * WHASH_INPUT);
  for (let i = 0; i < pixels.length; i++) {
    pixels[i] = data[i];
  }

  let n = WHASH_INPUT;
  while (n > WHASH_SIZE) {
    haar2dLevel(pixels, n);
    // Keep LL (top-left n/2 × n/2) densely packed for next level.
    const half = n >> 1;
    const next = new Float64Array(half * half);
    for (let y = 0; y < half; y++) {
      for (let x = 0; x < half; x++) {
        next[y * half + x] = pixels[y * n + x];
      }
    }
    for (let i = 0; i < next.length; i++) {
      pixels[i] = next[i];
    }
    n = half;
  }

  const ll: number[] = [];
  for (let i = 0; i < WHASH_SIZE * WHASH_SIZE; i++) {
    ll.push(pixels[i]);
  }
  const sorted = ll.toSorted((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)];

  let bits = "";
  for (const value of ll) {
    bits += value >= median ? "1" : "0";
  }
  return bitsToHex(bits);
}
