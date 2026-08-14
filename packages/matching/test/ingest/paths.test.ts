import { describe, expect, it } from "vitest";

import {
  canonicalBlobPath,
  frameBlobPath,
  isStagingBlobPath,
  tempBlobPath,
} from "../../src/ingest/paths";

describe("blob paths", () => {
  it("builds canonical content-addressed path", () => {
    expect(canonicalBlobPath("abc123")).toBe("videos/abc123.mp4");
  });

  it("builds temp upload path", () => {
    expect(tempBlobPath("uuid-1")).toBe("videos/tmp/uuid-1.mp4");
  });

  it("accepts only uuid staging paths", () => {
    expect(
      isStagingBlobPath("videos/tmp/123e4567-e89b-12d3-a456-426614174000.mp4"),
    ).toBe(true);
    expect(isStagingBlobPath("videos/abc123.mp4")).toBe(false);
    expect(isStagingBlobPath("videos/tmp/not-a-uuid.mp4")).toBe(false);
  });

  it("builds content-addressed sample frame path", () => {
    expect(frameBlobPath("abc123", 3)).toBe("frames/abc123/3.jpg");
  });
});
