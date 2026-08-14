import { defineConfig } from "oxfmt";

export default defineConfig({
  printWidth: 80,
  ignorePatterns: [
    ".next/**",
    "dist/**",
    ".turbo/**",
    ".cache/**",
    "**/generated/**",
    "pnpm-lock.yaml",
    "**/*.hbs",
  ],
  sortImports: {
    groups: [
      [
        "type-builtin",
        "type-external",
        "type-internal",
        "type-subpath",
        "type-parent",
        "type-sibling",
        "type-index",
      ],
      ["builtin", "external"],
      ["internal", "subpath"],
      ["parent", "sibling", "index"],
      "style",
      "unknown",
    ],
    internalPattern: ["^@framekin/", "^~/"],
    newlinesBetween: true,
  },
  sortTailwindcss: {
    functions: ["cn", "cva", "cx"],
  },
});
