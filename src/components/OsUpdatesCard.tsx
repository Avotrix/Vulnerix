import { Link } from "react-router-dom";
import { RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useOsUpdates } from "@/hooks/useOsUpdates";

/** How many PCs miss a Windows or macOS update for 14 days or more. Hidden when there are none. */
export const OsUpdatesCard = () => {
  const { data = [] } = useOsUpdates();
  const overdue = data.filter((u) => u.status === "overdue");
  if (overdue.length === 0) return null;
  const exploited = overdue.filter((u) => u.exploited > 0).length;
  return (
    <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-border bg-card p-6">
      <div className="flex items-center gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-severity-critical/10">
          <RefreshCw className="h-5 w-5 text-severity-critical" />
        </div>
        <div>
          <h2 className="font-display text-lg font-semibold text-foreground">
            {overdue.length} PC{overdue.length === 1 ? "" : "s"} with overdue system updates
          </h2>
          <p className="text-sm text-muted-foreground">
            A Windows or macOS security update has been missing for 14 days or more
            {exploited > 0 && `; on ${exploited} of them it fixes a flaw used in real attacks`}.
          </p>
        </div>
      </div>
      <Link to="/assets?updates=overdue">
        <Button variant="outline" size="sm">View PCs</Button>
      </Link>
    </section>
  );
};
