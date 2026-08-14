import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    name: "@framekin/shared",
    environment: "node",
    include: ["test/**/*.test.ts"],
    globals: true,
  },
});
