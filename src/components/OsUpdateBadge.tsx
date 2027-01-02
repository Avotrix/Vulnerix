import { RefreshCw } from "lucide-react";
import { OS_UPDATE_LABEL, type OsUpdate, osUpdateDetail, type OsUpdateStatus } from "@/lib/osUpdates";
import { cn } from "@/lib/utils";

const TONE: Record<OsUpdateStatus, string> = {
  overdue: "rounded-full px-2 py-0.5 font-semibold bg-severity-critical/15 text-severity-critical",
  available: "rounded-full px-2 py-0.5 font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-400",
  up_to_date: "text-muted-foreground",
  unknown: "text-muted-foreground",
};

/** Is Windows or macOS up to date on this PC? Shows nothing for other systems and until the data is loaded. */
export const OsUpdateBadge = ({ update }: { update?: OsUpdate }) =>
  update ? (
    <span className={cn("inline-flex items-center gap-1 text-xs whitespace-nowrap", TONE[update.status])} title={osUpdateDetail(update)}>
      {(update.status === "overdue" || update.status === "available") && <RefreshCw className="h-3 w-3" />}
      {OS_UPDATE_LABEL[update.status]}
    </span>
  ) : null;
