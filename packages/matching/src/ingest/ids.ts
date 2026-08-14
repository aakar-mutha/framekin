import { randomBytes, randomUUID } from "node:crypto";

export function generateVideoId(): string {
  const num = randomBytes(4).readUInt32BE(0) % 100_000_000;
  return num.toString().padStart(8, "0");
}

export function generateRunId(): string {
  return randomUUID();
}

export function orderPairIds(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a];
}
