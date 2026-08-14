export function sampleTimestamps(durationMs: number, count: number): number[] {
  if (durationMs <= 0) {
    return [];
  }
  const start = durationMs * 0.05;
  const end = durationMs * 0.95;
  if (count === 1) {
    return [Math.floor(durationMs / 2)];
  }
  return Array.from({ length: count }, (_, index) => {
    const ratio = index / (count - 1);
    return Math.floor(start + (end - start) * ratio);
  });
}
