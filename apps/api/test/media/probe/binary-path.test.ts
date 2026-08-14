import { describe, expect, it } from "vitest";

import {
  resolveFfmpegPath,
  resolveFfprobePath,
} from "../../../src/media/probe/binary-path";

describe("resolveFfmpegPath", () => {
  it("returns a path from ffmpeg-static", () => {
    const path = resolveFfmpegPath();
    expect(path.length).toBeGreaterThan(0);
    expect(path.toLowerCase()).toMatch(/ffmpeg/);
  });
});

describe("resolveFfprobePath", () => {
  it("returns a path from @ffprobe-installer/ffprobe", () => {
    const path = resolveFfprobePath();
    expect(path.length).toBeGreaterThan(0);
    expect(path.toLowerCase()).toMatch(/ffprobe/);
  });
});
