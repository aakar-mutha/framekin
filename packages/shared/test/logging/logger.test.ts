import { describe, expect, it } from "vitest";

import { createLogger, log, logError, logger } from "../../src/logging";

describe("@framekin/shared/logging", () => {
  it("exports a pino root logger", () => {
    expect(logger).toBeDefined();
    expect(typeof logger.info).toBe("function");
    expect(typeof logger.error).toBe("function");
  });

  it("createLogger binds scope", () => {
    const child = createLogger("r2");
    expect(child.bindings()).toMatchObject({ scope: "r2" });
  });

  it("helpers do not throw", () => {
    expect(() => log("test", "hello", { n: 1 })).not.toThrow();
    expect(() =>
      logError("test", "boom", new Error("x"), { id: "1" }),
    ).not.toThrow();
  });
});
