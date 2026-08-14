import { describe, expect, it } from "vitest";

import {
  DEBUG_ROUTES_ENABLED,
  MAX_FILE_BYTES,
  MAX_FILES,
  MAX_UPLOAD_BYTES,
} from "../src/config";

describe("upload config", () => {
  it("caps per-request file count and aggregate size", () => {
    expect(MAX_FILES).toBe(50);
    expect(MAX_FILE_BYTES).toBe(1024 * 1024 * 1024);
    expect(MAX_UPLOAD_BYTES).toBe(10 * 1024 * 1024 * 1024);
    expect(typeof DEBUG_ROUTES_ENABLED).toBe("boolean");
  });
});
