import { Link } from "react-router-dom";
import { CalendarX2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SupportBadge } from "@/components/SupportBadge";
import { useTechStackSupport } from "@/hooks/useSupport";
import { needsAttention } from "@/lib/support";

const SHOWN = 5;

/** Products that no longer get security updates, or stop getting them within 90 days. Hidden when there are none. */
export const SupportCard = () => {
  const { data = [] } = useTechStackSupport();
  const items = data.filter(needsAttention);
  if (items.length === 0) return null;
  const ended = items.filter((i) => i.status === "ended").length;
  const soon = items.length - ended;

  return (
    <section className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex items-center justify-between gap-4 border-b border-border p-6">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-severity-critical/10">
            <CalendarX2 className="h-5 w-5 text-severity-critical" />
          </div>
          <div>
            <h2 className="font-display text-lg font-semibold text-foreground">No longer supported</h2>
            <p className="text-sm text-muted-foreground">
              {[ended && `${ended} product${ended === 1 ? "" : "s"} without security updates`, soon && `${soon} ending within 90 days`].filter(Boolean).join(", ")}
            </p>
          </div>
        </div>
        <Link to="/tech-stack?support=attention">
          <Button variant="outline" size="sm">View all {items.length}</Button>
        </Link>
      </div>
      <ul className="divide-y divide-border">
        {items.slice(0, SHOWN).map((i) => (
          <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 px-6 py-3 text-sm">
            <span className="min-w-0 [overflow-wrap:anywhere]">
              <span className="font-medium text-foreground">{i.vendor} {i.product}</span>{" "}
              <span className="font-mono text-xs">{i.version}</span>
              {i.org_name && <span className="text-muted-foreground"> · {i.org_name}</span>}
            </span>
            <SupportBadge support={i} />
          </li>
        ))}
      </ul>
    </section>
  );
};
