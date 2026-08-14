import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

export function LibrarySection({
  icon: Icon,
  title,
  description,
  empty,
  showEmpty = false,
  action,
  children,
  className,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  empty?: { title: string; description: string };
  showEmpty?: boolean;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="font-heading text-2xl font-semibold tracking-tight">
            {title}
          </h2>
          <p className="text-muted-foreground mt-1 text-sm">{description}</p>
        </div>
        {action}
      </div>

      {showEmpty && empty ? (
        <div className="border-border bg-muted/20 flex flex-col items-center justify-center gap-3 rounded-2xl border border-dashed px-6 py-20 text-center">
          <div className="bg-muted flex size-14 items-center justify-center rounded-full">
            <Icon className="text-muted-foreground/70 size-7" />
          </div>
          <div className="max-w-sm space-y-1">
            <p className="font-medium">{empty.title}</p>
            <p className="text-muted-foreground text-sm">{empty.description}</p>
          </div>
        </div>
      ) : (
        <div className={className}>{children}</div>
      )}
    </section>
  );
}
