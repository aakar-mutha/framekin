"use client";

import type { CSSProperties } from "react";
import type { ToasterProps } from "sonner";

import { Toaster as Sonner, toast } from "sonner";

import { useTheme } from "./theme";

const toasterStyle: CSSProperties & Record<string, string> = {
  "--normal-bg": "var(--popover)",
  "--normal-text": "var(--popover-foreground)",
  "--normal-border": "var(--border)",
};

export const Toaster = ({ ...props }: ToasterProps) => {
  const { themeMode } = useTheme();

  return (
    <Sonner
      theme={themeMode === "auto" ? "system" : themeMode}
      className="toaster group"
      style={toasterStyle}
      {...props}
    />
  );
};

export { toast };
