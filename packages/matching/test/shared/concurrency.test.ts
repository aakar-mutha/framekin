import { describe, expect, it } from "vitest";

import { mapWithConcurrency } from "../../src/shared/concurrency";

describe("mapWithConcurrency", () => {
  it("preserves order", async () => {
    const out = await mapWithConcurrency([1, 2, 3, 4], 2, async (n) => n * 2);
    expect(out).toEqual([2, 4, 6, 8]);
  });

  it("respects concurrency cap", async () => {
    let inFlight = 0;
    let maxInFlight = 0;

    await mapWithConcurrency([0, 1, 2, 3, 4], 2, async () => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, 20));
      inFlight -= 1;
      return true;
    });

    expect(maxInFlight).toBeLessThanOrEqual(2);
  });

  it("returns empty for empty input", async () => {
    const out = await mapWithConcurrency([], 4, async () => 1);
    expect(out).toEqual([]);
  });
});
