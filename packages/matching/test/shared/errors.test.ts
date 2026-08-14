import { describe, expect, it } from "vitest";

import {
  ClientRequestError,
  InfraError,
  InvalidStagingPathError,
  isClientRequestError,
  isTerminalMediaError,
  NotMp4FileError,
  TerminalMediaError,
} from "../../src/shared/errors";

describe("error classification", () => {
  it("identifies terminal media errors", () => {
    expect(isTerminalMediaError(new TerminalMediaError("corrupt"))).toBe(true);
    expect(isTerminalMediaError(new InfraError("timeout"))).toBe(false);
    expect(isTerminalMediaError(new Error("random"))).toBe(false);
  });

  it("identifies client request errors with HTTP status", () => {
    const staging = new InvalidStagingPathError("videos/tmp/x.mp4");
    expect(isClientRequestError(staging)).toBe(true);
    expect(staging.httpStatus).toBe(400);

    const notMp4 = new NotMp4FileError("clip.mov");
    expect(isClientRequestError(notMp4)).toBe(true);
    expect(notMp4.httpStatus).toBe(400);

    expect(isClientRequestError(new ClientRequestError("bad", 422))).toBe(true);
    expect(isClientRequestError(new Error("nope"))).toBe(false);
  });
});
