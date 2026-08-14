import type * as R2Module from "@framekin/shared/r2";

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@framekin/shared/db", () => ({
  getPrisma: vi.fn(() => ({
    $queryRaw: vi.fn().mockResolvedValue([1]),
  })),
}));

vi.mock("@framekin/shared/r2", async (importOriginal) => {
  const actual = await importOriginal<typeof R2Module>();
  return {
    ...actual,
    assertR2Credentials: vi.fn(),
    headObject: vi.fn(),
    getObject: vi.fn(),
  };
});

import { assertR2Credentials, headObject } from "@framekin/shared/r2";

import { createApp } from "../../src/app";

describe("createApp", () => {
  beforeEach(() => {
    vi.mocked(assertR2Credentials).mockImplementation(() => {});
    vi.mocked(headObject).mockResolvedValue(false);
  });

  it("GET /health reports readiness without boot side effects", async () => {
    const app = createApp();
    const res = await app.request("/health");

    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      ok: true,
      process: true,
      postgres: "ok",
      r2: "ok",
    });
  });

  it("GET /videos/:id/thumbnail rejects non-integer sample", async () => {
    const app = createApp();
    const res = await app.request("/videos/vid1/thumbnail?sample=abc");

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({
      error: "invalid sample index",
    });
  });

  it("GET /videos/:id/thumbnail rejects out-of-range sample", async () => {
    const app = createApp();
    const res = await app.request("/videos/vid1/thumbnail?sample=99");

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({
      error: "invalid sample index",
    });
  });

  it("GET /videos/:id/playback rejects multi-range requests", async () => {
    const app = createApp();
    const res = await app.request("/videos/vid1/playback", {
      headers: { Range: "bytes=0-1,2-3" },
    });

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({ error: "invalid range" });
  });

  it("GET /videos/:id/playback rejects non-bytes range units", async () => {
    const app = createApp();
    const res = await app.request("/videos/vid1/playback", {
      headers: { Range: "items=0-1" },
    });

    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({ error: "invalid range" });
  });
});
