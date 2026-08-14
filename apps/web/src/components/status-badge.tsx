import type { VideoStatus } from "~/lib/matching-types";

import { Loader2 } from "lucide-react";
import { Badge } from "~/components/ui/badge";
import { statusBadgeVariant, statusLabel } from "~/lib/videos";

type StatusBadgeProps = {
  status: VideoStatus;
  matching?: boolean;
};

export function StatusBadge({ status, matching = false }: StatusBadgeProps) {
  const showSpinner =
    status === "processing" || (status === "ready" && matching);

  return (
    <Badge variant={statusBadgeVariant(status)}>
      {showSpinner ? (
        <span className="inline-flex items-center gap-1">
          <Loader2 className="size-3 animate-spin" />
          {statusLabel(status, matching)}
        </span>
      ) : (
        statusLabel(status, matching)
      )}
    </Badge>
  );
}
