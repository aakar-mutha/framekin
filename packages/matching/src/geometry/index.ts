import type { RatioBucket } from "../shared/types";

const CANONICAL: Record<Exclude<RatioBucket, "Other">, number> = {
  "9:16": 9 / 16,
  "1:1": 1,
  "4:5": 4 / 5,
  "16:9": 16 / 9,
};

const TOLERANCE = 0.01;

export type GeometryInput = {
  width: number;
  height: number;
  rotation?: number;
  sarNum?: number;
  sarDen?: number;
};

/* Display Aspect Ratio (DAR) */
export function computeDar(input: GeometryInput): number {
  let { width, height } = input;
  const rotation = normalizeRotationDegrees(input.rotation ?? 0);
  const quarterTurns = rotation === 90 || rotation === 270;
  if (quarterTurns) {
    [width, height] = [height, width];
  }
  let sarNum = input.sarNum ?? 1;
  let sarDen = input.sarDen ?? 1;
  if (quarterTurns) {
    [sarNum, sarDen] = [sarDen, sarNum];
  }
  return (width * sarNum) / (height * sarDen);
}

export function normalizeRotationDegrees(rotation: number): number {
  if (!Number.isFinite(rotation)) {
    return 0;
  }
  const normalized = ((Math.round(rotation) % 360) + 360) % 360;
  const nearest = [0, 90, 180, 270].reduce((best, candidate) =>
    Math.abs(candidate - normalized) < Math.abs(best - normalized)
      ? candidate
      : best,
  );
  return nearest;
}

const CANONICAL_BUCKETS = [
  "9:16",
  "1:1",
  "4:5",
  "16:9",
] as const satisfies ReadonlyArray<Exclude<RatioBucket, "Other">>;

export function ratioBucket(dar: number): RatioBucket {
  for (const name of CANONICAL_BUCKETS) {
    const expected = CANONICAL[name];
    if (Math.abs(dar - expected) / expected <= TOLERANCE) {
      return name;
    }
  }
  return "Other";
}

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y !== 0) {
    const temp = y;
    y = x % y;
    x = temp;
  }
  return x;
}

export function simplifyRatio(
  dar: number,
  options: { maxDenominator?: number } = {},
): string {
  const maxDenominator = options.maxDenominator ?? 100;
  let bestNum = 1;
  let bestDen = 1;
  let bestError = Number.POSITIVE_INFINITY;

  for (let den = 1; den <= maxDenominator; den++) {
    const num = Math.round(dar * den);
    const error = Math.abs(dar - num / den);
    if (error < bestError) {
      bestError = error;
      bestNum = num;
      bestDen = den;
    }
  }

  const divisor = gcd(bestNum, bestDen);
  return `${bestNum / divisor}:${bestDen / divisor}`;
}

export function classifyVideoGeometry(input: GeometryInput) {
  const displayAspectRatio = computeDar(input);
  const bucket = ratioBucket(displayAspectRatio);
  const aspectRatio = simplifyRatio(displayAspectRatio);
  const status = bucket === "Other" ? ("other" as const) : ("ready" as const);
  return {
    displayAspectRatio,
    ratioBucket: bucket,
    aspectRatio,
    status,
  };
}
