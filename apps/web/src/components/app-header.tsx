"use client";

import type { ViewMode } from "~/lib/videos";

import { Layers, Library, ListOrdered, Upload } from "lucide-react";
import { ThemeToggle } from "~/components/theme-toggle";
import { Button } from "~/components/ui/button";
import { cn } from "~/lib/utils";

type AppHeaderProps = {
  view: ViewMode;
  onViewChange: (view: ViewMode) => void;
  onUploadClick: () => void;
  stats: {
    groups: number;
    matched: number;
    videos: number;
    queue: number;
    excluded: number;
    matching: boolean;
    uploading: boolean;
  };
};

const views: Array<{
  id: ViewMode;
  label: string;
  icon: typeof Layers;
}> = [
  { id: "groups", label: "Groups", icon: Layers },
  { id: "library", label: "Library", icon: Library },
  { id: "queue", label: "Queue", icon: ListOrdered },
];

export function AppHeader({
  view,
  onViewChange,
  onUploadClick,
  stats,
}: AppHeaderProps) {
  return (
    <header className="bg-background/90 sticky top-0 z-30 border-b backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl flex-col gap-4 px-6 py-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="bg-primary text-primary-foreground flex size-10 items-center justify-center rounded-xl shadow-sm">
              <Layers className="size-5" />
            </div>
            <div>
              <h1 className="font-heading text-xl font-semibold tracking-tight">
                Framekin
              </h1>
              <p className="text-muted-foreground text-xs">
                Cross-ratio creative matching
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="text-muted-foreground hidden items-center gap-3 text-xs sm:flex">
              <span>{stats.videos} videos</span>
              <span className="text-border">·</span>
              <span>
                {stats.matched} matched / {stats.groups} groups
              </span>
              {stats.queue > 0 ? (
                <>
                  <span className="text-border">·</span>
                  <span className="text-amber-600 dark:text-amber-400">
                    {stats.queue} analyzing
                  </span>
                </>
              ) : null}
              {stats.matching ? (
                <>
                  <span className="text-border">·</span>
                  <span className="text-amber-600 dark:text-amber-400">
                    matching
                  </span>
                </>
              ) : null}
              {stats.uploading ? (
                <>
                  <span className="text-border">·</span>
                  <span className="text-amber-600 dark:text-amber-400">
                    uploading
                  </span>
                </>
              ) : null}
            </div>
            <Button type="button" onClick={onUploadClick}>
              <Upload />
              Upload
            </Button>
            <ThemeToggle />
          </div>
        </div>

        <nav className="bg-muted/50 flex gap-1 rounded-lg p-1">
          {views.map(({ id, label, icon: Icon }) => {
            const count =
              id === "groups"
                ? stats.groups
                : id === "library"
                  ? stats.videos
                  : stats.queue + stats.excluded;

            return (
              <button
                key={id}
                type="button"
                onClick={() => onViewChange(id)}
                className={cn(
                  "inline-flex flex-1 items-center justify-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition-colors sm:flex-none",
                  view === id
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <Icon className="size-4" />
                {label}
                <span
                  className={cn(
                    "rounded-full px-1.5 py-0.5 text-xs",
                    view === id
                      ? "bg-muted text-muted-foreground"
                      : "bg-background/60",
                    id === "queue" &&
                      (stats.queue > 0 || stats.matching || stats.uploading)
                      ? "text-amber-700 dark:text-amber-400"
                      : null,
                  )}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
