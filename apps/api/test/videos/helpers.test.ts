import type { VideoListItem } from "@framekin/matching";

import { describe, expect, it } from "vitest";

import {
  parseRatioFilter,
  toVideoApiItem,
} from "../../src/server/videos/helpers";

describe("parseRatioFilter", () => {
  it("accepts canonical ratio filters", () => {
    expect(parseRatioFilter("9:16")).toEqual({ ok: true, ratio: "9:16" });
    expect(parseRatioFilter(null)).toEqual({ ok: true });
  });

  it("rejects non-canonical ratio filters", () => {
    expect(parseRatioFilter("Other")).toEqual({ ok: false });
    expect(parseRatioFilter("7:3")).toEqual({ ok: false });
  });
});

describe("toVideoApiItem", () => {
  it("maps a typed video list item to the API response shape", () => {
    const item: VideoListItem = {
      video_id: "59936273",
      width: 1080,
      height: 1920,
      aspect_ratio: "9:16",
      ratio_bucket: "9:16",
      filename: "a.mp4",
      status: "ready",
      error: null,
    };
    expect(toVideoApiItem(item)).toEqual({
      video_id: "59936273",
      width: 1080,
      height: 1920,
      aspect_ratio: "9:16",
      ratio_bucket: "9:16",
      filename: "a.mp4",
      status: "ready",
      error: null,
    });
  });

  it("fills null width/height/aspect with safe defaults", () => {
    const item: VideoListItem = {
      video_id: "x",
      width: null,
      height: null,
      aspect_ratio: null,
      ratio_bucket: null,
      filename: "x.mp4",
      status: "processing",
      error: "boom",
    };
    expect(toVideoApiItem(item)).toEqual({
      video_id: "x",
      width: 0,
      height: 0,
      aspect_ratio: "0:0",
      ratio_bucket: "Other",
      filename: "x.mp4",
      status: "processing",
      error: "boom",
    });
  });
});
