"use client";

import type { ThemeMode } from "@framekin/ui/theme";

import { useTheme } from "@framekin/ui/theme";
import { Monitor, Moon, Sun } from "lucide-react";
import { Button } from "~/components/ui/button";

const cycle: ThemeMode[] = ["light", "dark", "auto"];

function nextMode(current: ThemeMode): ThemeMode {
  const index = cycle.indexOf(current);
  return cycle[(index + 1) % cycle.length] ?? "auto";
}

function ThemeIcon({ mode }: { mode: ThemeMode }) {
  switch (mode) {
    case "light":
      return <Sun />;
    case "dark":
      return <Moon />;
    case "auto":
      return <Monitor />;
    default: {
      const _exhaustive: never = mode;
      return _exhaustive;
    }
  }
}

export function ThemeToggle() {
  const { themeMode, setTheme } = useTheme();

  return (
    <Button
      type="button"
      variant="outline"
      size="icon"
      onClick={() => setTheme(nextMode(themeMode))}
      aria-label={`Theme: ${themeMode}. Click to change.`}
      title={`Theme: ${themeMode}`}
    >
      <ThemeIcon mode={themeMode} />
    </Button>
  );
}
