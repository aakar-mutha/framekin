import { ClientRequestError, SAMPLE_COUNT } from "@framekin/matching";
import { describe, expect, it } from "vitest";

import {
  parseThumbnailSampleIndex,
  validateThumbnailSampleIndex,
} from "../../../src/server/videos/sample-index";

describe("validateThumbnailSampleIndex", () => {
  it("accepts indices in [0, SAMPLE_COUNT)", () => {
    expect(() => validateThumbnailSampleIndex(0)).not.toThrow();
    expect(() => validateThumbnailSampleIndex(SAMPLE_COUNT - 1)).not.toThrow();
  });

  it("rejects out-of-range and non-integer indices", () => {
    expect(() => validateThumbnailSampleIndex(SAMPLE_COUNT)).toThrow(
      ClientRequestError,
    );
    expect(() => validateThumbnailSampleIndex(-1)).toThrow(ClientRequestError);
    expect(() => validateThumbnailSampleIndex(1.5)).toThrow(ClientRequestError);
  });
});

describe("parseThumbnailSampleIndex", () => {
  it("returns undefined when sample is omitted", () => {
    expect(parseThumbnailSampleIndex(undefined)).toBeUndefined();
    expect(parseThumbnailSampleIndex("")).toBeUndefined();
  });

  it("parses valid sample query values", () => {
    expect(parseThumbnailSampleIndex("0")).toBe(0);
    expect(parseThumbnailSampleIndex("12")).toBe(12);
  });

  it("rejects invalid sample query values", () => {
    expect(() => parseThumbnailSampleIndex("abc")).toThrow(ClientRequestError);
    expect(() => parseThumbnailSampleIndex("99")).toThrow(ClientRequestError);
  });
});
