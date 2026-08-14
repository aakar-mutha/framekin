import { describe, expect, it } from "vitest";

import {
  computeDar,
  ratioBucket,
  simplifyRatio,
  classifyVideoGeometry,
} from "../../src/geometry";

describe("computeDar", () => {
  it("computes DAR with default SAR 1:1", () => {
    expect(computeDar({ width: 1920, height: 1080 })).toBeCloseTo(16 / 9);
  });

  it("applies SAR when present", () => {
    expect(
      computeDar({
        width: 1440,
        height: 1080,
        sarNum: 4,
        sarDen: 3,
      }),
    ).toBeCloseTo(16 / 9);
  });

  it("swaps dimensions for 90° rotation", () => {
    expect(computeDar({ width: 1920, height: 1080, rotation: 90 })).toBeCloseTo(
      9 / 16,
    );
  });

  it("swaps dimensions for 270° rotation", () => {
    expect(
      computeDar({ width: 1920, height: 1080, rotation: 270 }),
    ).toBeCloseTo(9 / 16);
  });

  it("normalizes negative quarter-turn rotation", () => {
    expect(
      computeDar({ width: 1920, height: 1080, rotation: -90 }),
    ).toBeCloseTo(9 / 16);
  });

  it("swaps SAR axes after quarter-turn rotation", () => {
    expect(
      computeDar({
        width: 1440,
        height: 1080,
        rotation: 90,
        sarNum: 4,
        sarDen: 3,
      }),
    ).toBeCloseTo(9 / 16);
  });
});

describe("ratioBucket", () => {
  it("classifies canonical buckets within 1% tolerance", () => {
    expect(ratioBucket(9 / 16)).toBe("9:16");
    expect(ratioBucket(1)).toBe("1:1");
    expect(ratioBucket(4 / 5)).toBe("4:5");
    expect(ratioBucket(16 / 9)).toBe("16:9");
  });

  it("returns Other for non-canonical ratios", () => {
    expect(ratioBucket(7 / 3)).toBe("Other");
    expect(ratioBucket(21 / 9)).toBe("Other");
  });
});

describe("simplifyRatio", () => {
  it("approximates display ratio as a readable label", () => {
    expect(simplifyRatio(16 / 9)).toBe("16:9");
    expect(simplifyRatio(7 / 3)).toBe("7:3");
  });
});

describe("classifyVideoGeometry", () => {
  it("marks canonical 9:16 as ready bucket", () => {
    const result = classifyVideoGeometry({
      width: 576,
      height: 1024,
      rotation: 0,
      sarNum: 1,
      sarDen: 1,
    });
    expect(result.ratioBucket).toBe("9:16");
    expect(result.status).toBe("ready");
    expect(result.aspectRatio).toBe("9:16");
  });

  it("marks ultrawide as Other with other status", () => {
    const result = classifyVideoGeometry({
      width: 1470,
      height: 630,
      rotation: 0,
      sarNum: 1,
      sarDen: 1,
    });
    expect(result.ratioBucket).toBe("Other");
    expect(result.status).toBe("other");
    expect(result.aspectRatio).toBe("7:3");
  });
});
