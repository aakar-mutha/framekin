import { glob } from "node:fs/promises";
import path from "node:path";

const GLOB_CHARS = /[*?[\]{}]/;

/**
 * Expand shell-style globs on Windows (and no-op when the shell already expanded).
 * Returns a de-duplicated, locale-sorted list of file paths.
 */
export async function expandCliGlobs(argv, { label = "paths" } = {}) {
  const expanded = [];

  for (const arg of argv) {
    if (!GLOB_CHARS.test(arg)) {
      expanded.push(path.resolve(arg));
      continue;
    }

    const matches = [];
    for await (const match of glob(arg, { nodir: true })) {
      matches.push(path.resolve(match));
    }

    if (matches.length === 0) {
      console.error(`No files matched ${label}: ${arg}`);
      process.exit(1);
    }

    expanded.push(...matches);
  }

  return [...new Set(expanded)].toSorted((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: "base" }),
  );
}
