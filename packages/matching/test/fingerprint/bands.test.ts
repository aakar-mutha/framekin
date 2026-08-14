import { describe, expect, it } from "vitest";

import {
  MATCH_BAND_COUNT,
  MATCH_BAND_HEX_LEN,
  bandKeysFromDctHex,
  bandKeysFromSamples,
} from "../../src/fingerprint/bands";

describe("bandKeysFromDctHex", () => {
  it("splits a 64-char hex into 32 band keys of 2 hex chars", () => {
    const hex = "0123456789abcdef".repeat(4);
    const keys = bandKeysFromDctHex(hex);
    expect(keys).toHaveLength(MATCH_BAND_COUNT);
    expect(keys[0]).toBe("0:01");
    expect(keys[1]).toBe("1:23");
    expect(
      keys.every((k) => k.split(":")[1].length === MATCH_BAND_HEX_LEN),
    ).toBe(true);
  });
});

describe("bandKeysFromSamples", () => {
  it("skips non-informative samples", () => {
    const keys = bandKeysFromSamples([
      {
        informative: false,
        centerCrop: { dct: "a".repeat(64) },
      },
      {
        informative: true,
        centerCrop: { dct: "b".repeat(64) },
      },
    ]);
    expect(keys.some((k) => k.includes("bb"))).toBe(true);
    expect(keys.some((k) => k.includes("aa"))).toBe(false);
  });

  it("indexes middle-band DCT keys with an m: prefix", () => {
    const keys = bandKeysFromSamples([
      {
        informative: true,
        centerCrop: { dct: "c".repeat(64) },
        middleBand: { dct: "d".repeat(64) },
      },
    ]);
    expect(keys.some((k) => k.startsWith("m:") && k.includes("dd"))).toBe(true);
    expect(keys.some((k) => !k.startsWith("m:") && k.includes("cc"))).toBe(
      true,
    );
  });

  it("indexes region and vertical-strip DCT keys for off-center crops", () => {
    const keys = bandKeysFromSamples([
      {
        informative: true,
        centerCrop: { dct: "c".repeat(64) },
        regions: [
          { dct: "e".repeat(64) },
          { dct: "f".repeat(64) },
          { dct: "a".repeat(64) },
        ],
        verticalStrips: [{ dct: "b".repeat(64) }, { dct: "1".repeat(64) }],
      },
    ]);
    expect(keys.some((k) => k.startsWith("r0:") && k.includes("ee"))).toBe(
      true,
    );
    expect(keys.some((k) => k.startsWith("s1:") && k.includes("11"))).toBe(
      true,
    );
  });
});
