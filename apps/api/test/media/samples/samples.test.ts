import { describe, expect, it } from "vitest";

import { sampleTimestamps } from "../../../src/media/samples/samples";

describe("sampleTimestamps", () => {
  it("samples between 5% and 95% of duration", () => {
    const timestamps = sampleTimestamps(10_000, 12);
    expect(timestamps[0]).toBe(500);
    expect(timestamps.at(-1)).toBe(9500);
    expect(timestamps).toHaveLength(12);
  });

  it("does not use duration as a match gate input", () => {
    const short = sampleTimestamps(5_000, 12);
    const long = sampleTimestamps(60_000, 12);
    expect(short.length).toBe(long.length);
  });
});
