import { describe, expect, it } from "vitest";

import {
  parseWorkerPoolSize,
  readFlyMachine,
} from "../../../src/server/deploy/fly-machines";

describe("readFlyMachine", () => {
  it("reads process group from config metadata", () => {
    expect(
      readFlyMachine({
        id: "m1",
        state: "stopped",
        config: { metadata: { fly_process_group: "worker" } },
      }),
    ).toEqual({ id: "m1", state: "stopped", processGroup: "worker" });
  });

  it("falls back to FLY_PROCESS_GROUP env on the machine config", () => {
    expect(
      readFlyMachine({
        id: "m2",
        state: "started",
        config: { env: { FLY_PROCESS_GROUP: "api" } },
      }),
    ).toEqual({ id: "m2", state: "started", processGroup: "api" });
  });

  it("defaults unlabeled machines to app", () => {
    expect(readFlyMachine({ id: "m3", state: "created" })).toEqual({
      id: "m3",
      state: "created",
      processGroup: "app",
    });
  });

  it("returns null for invalid entries", () => {
    expect(readFlyMachine(null)).toBeNull();
    expect(readFlyMachine({ state: "started" })).toBeNull();
  });
});

describe("parseWorkerPoolSize", () => {
  it("defaults to 2", () => {
    expect(parseWorkerPoolSize(undefined)).toBe(2);
    expect(parseWorkerPoolSize("")).toBe(2);
    expect(parseWorkerPoolSize("nope")).toBe(2);
    expect(parseWorkerPoolSize("0")).toBe(2);
  });

  it("parses a positive integer", () => {
    expect(parseWorkerPoolSize("3")).toBe(3);
  });
});
