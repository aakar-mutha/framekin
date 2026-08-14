import { describe, expect, it } from "vitest";

import {
  generateVideoId,
  generateRunId,
  orderPairIds,
} from "../../src/ingest/ids";

describe("generateVideoId", () => {
  it("returns an 8-digit numeric string", () => {
    const id = generateVideoId();
    expect(id).toMatch(/^\d{8}$/);
  });
});

describe("generateRunId", () => {
  it("returns a uuid-like string", () => {
    const id = generateRunId();
    expect(id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
    );
  });
});

describe("orderPairIds", () => {
  it("orders ids with smaller first", () => {
    expect(orderPairIds("30075217", "59936273")).toEqual([
      "30075217",
      "59936273",
    ]);
    expect(orderPairIds("59936273", "30075217")).toEqual([
      "30075217",
      "59936273",
    ]);
  });
});
