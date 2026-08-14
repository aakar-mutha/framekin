import { TerminalMediaError } from "@framekin/matching";
import { describe, expect, it } from "vitest";

import {
  assertVideoDimensions,
  MAX_VIDEO_DIMENSION,
  MAX_VIDEO_PIXELS,
} from "../../../src/media/probe/ffprobe";

describe("assertVideoDimensions", () => {
  it("accepts typical HD dimensions", () => {
    expect(() => assertVideoDimensions(1920, 1080)).not.toThrow();
  });

  it("accepts dimensions at the side limit", () => {
    expect(() => assertVideoDimensions(MAX_VIDEO_DIMENSION, 1)).not.toThrow();
    expect(() => assertVideoDimensions(1, MAX_VIDEO_DIMENSION)).not.toThrow();
  });

  it("rejects non-finite dimensions", () => {
    expect(() => assertVideoDimensions(Number.NaN, 1080)).toThrow(
      TerminalMediaError,
    );
    expect(() => assertVideoDimensions(1920, Number.POSITIVE_INFINITY)).toThrow(
      TerminalMediaError,
    );
  });

  it("rejects zero or negative dimensions", () => {
    expect(() => assertVideoDimensions(0, 1080)).toThrow(TerminalMediaError);
    expect(() => assertVideoDimensions(1920, -1)).toThrow(TerminalMediaError);
  });

  it("rejects sides above the limit", () => {
    expect(() => assertVideoDimensions(MAX_VIDEO_DIMENSION + 1, 1080)).toThrow(
      TerminalMediaError,
    );
    expect(() => assertVideoDimensions(1080, MAX_VIDEO_DIMENSION + 1)).toThrow(
      TerminalMediaError,
    );
  });

  it("rejects pixel counts above the limit", () => {
    const side = Math.floor(Math.sqrt(MAX_VIDEO_PIXELS)) + 1;
    expect(() => assertVideoDimensions(side, side)).toThrow(TerminalMediaError);
  });
});
