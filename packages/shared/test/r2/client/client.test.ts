import { afterEach, describe, expect, it, vi } from "vitest";

async function loadR2Client(
  overrides: Record<string, string | undefined> = {},
) {
  vi.resetModules();
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
  return Promise.all([
    import("../../../src/r2/client/client"),
    import("../../../src/env"),
  ]).then(([client, env]) => ({ ...client, ...env }));
}

describe("r2 client", () => {
  afterEach(() => {
    vi.resetModules();
  });

  it("uses video/mp4 content type", async () => {
    const { VIDEO_CONTENT_TYPE } = await loadR2Client();
    expect(VIDEO_CONTENT_TYPE).toBe("video/mp4");
  });

  it("requires full R2 credential set", async () => {
    const { assertR2Credentials } = await loadR2Client({
      R2_ENDPOINT: undefined,
      R2_BUCKET: undefined,
      R2_ACCESS_KEY_ID: undefined,
      R2_SECRET_ACCESS_KEY: undefined,
    });
    expect(() => assertR2Credentials()).toThrow(/R2_ENDPOINT/);

    const { assertR2Credentials: assertWithCreds, hasR2Credentials } =
      await loadR2Client({
        R2_ENDPOINT:
          "https://b1c5d4d3b45cac28c4563d4e3ae068ce.r2.cloudflarestorage.com",
        R2_BUCKET: "framekin-test",
        R2_ACCESS_KEY_ID: "key",
        R2_SECRET_ACCESS_KEY: "secret",
      });
    expect(hasR2Credentials).toBe(true);
    expect(() => assertWithCreds()).not.toThrow();
  });

  it("builds path-style object URLs", async () => {
    const { objectUrl } = await loadR2Client({
      R2_ENDPOINT:
        "https://b1c5d4d3b45cac28c4563d4e3ae068ce.r2.cloudflarestorage.com",
      R2_BUCKET: "framekin-test",
      R2_ACCESS_KEY_ID: "key",
      R2_SECRET_ACCESS_KEY: "secret",
    });
    expect(objectUrl("videos/abc.mp4")).toBe(
      "https://b1c5d4d3b45cac28c4563d4e3ae068ce.r2.cloudflarestorage.com/framekin-test/videos/abc.mp4",
    );
  });
});
