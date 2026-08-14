import { ClientRequestError } from "@framekin/matching";
import { describe, expect, it } from "vitest";

import { validateByteRangeHeader } from "../../../src/server/videos/range-header";

describe("validateByteRangeHeader", () => {
  it("allows missing or empty range", () => {
    expect(validateByteRangeHeader(undefined)).toBeUndefined();
    expect(validateByteRangeHeader(null)).toBeUndefined();
    expect(validateByteRangeHeader("")).toBeUndefined();
    expect(validateByteRangeHeader("   ")).toBeUndefined();
  });

  it("accepts closed and open-ended byte ranges", () => {
    expect(validateByteRangeHeader("bytes=0-499")).toBe("bytes=0-499");
    expect(validateByteRangeHeader("bytes=500-")).toBe("bytes=500-");
  });

  it("rejects multi-range requests", () => {
    expect(() => validateByteRangeHeader("bytes=0-1,2-3")).toThrow(
      ClientRequestError,
    );
  });

  it("rejects non-bytes units and malformed values", () => {
    expect(() => validateByteRangeHeader("items=0-1")).toThrow(
      ClientRequestError,
    );
    expect(() => validateByteRangeHeader("bytes=-500")).toThrow(
      ClientRequestError,
    );
    expect(() => validateByteRangeHeader("bytes=5-2")).toThrow(
      ClientRequestError,
    );
  });
});
