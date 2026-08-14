import { defineConfig } from "oxlint";

export default defineConfig({
  options: {
    typeAware: true,
    typeCheck: true,
  },
  plugins: [
    "typescript",
    "react",
    "react-hooks",
    "nextjs",
    "import",
    "unicorn",
  ],
  categories: {
    correctness: "error",
    suspicious: "warn",
  },
  ignorePatterns: [
    "**/*.config.*",
    "**/dist/**",
    "**/.next/**",
    "**/node_modules/**",
    "**/.turbo/**",
    "**/.cache/**",
    "**/turbo/generators/**",
    "**/generated/**",
  ],
  rules: {
    "no-underscore-dangle": [
      "error",
      {
        allow: ["_exhaustive", "__dirname"],
      },
    ],
    "import/no-unassigned-import": [
      "error",
      {
        allow: ["**/*.css"],
      },
    ],
    "typescript/no-unused-vars": [
      "error",
      {
        argsIgnorePattern: "^_",
        varsIgnorePattern: "^_",
      },
    ],
    "typescript/consistent-type-imports": [
      "warn",
      {
        prefer: "type-imports",
        fixStyle: "separate-type-imports",
      },
    ],
    "typescript/no-non-null-assertion": "error",
    "import/consistent-type-specifier-style": ["error", "prefer-top-level"],
    "react/react-in-jsx-scope": "off",
  },
  overrides: [
    {
      files: ["apps/web/**/*.{ts,tsx,js,jsx}"],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            paths: [
              {
                name: "process",
                importNames: ["env"],
                message:
                  "Use `import { env } from '~/env'` instead to ensure validated types.",
              },
            ],
          },
        ],
      },
    },
    {
      files: ["**/env.ts"],
      rules: {
        "no-restricted-imports": "off",
      },
    },
    {
      files: ["**/test/**/*.{ts,tsx}", "**/*.test.ts"],
      rules: {
        // Test files aren't in package emit projects; tsgolint misses ES2023 libs.
        "unicorn/no-array-sort": "off",
      },
    },
  ],
});
