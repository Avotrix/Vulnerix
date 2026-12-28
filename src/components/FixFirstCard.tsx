import { Link } from "react-router-dom";
import { Flame, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FixFirstList } from "@/components/FixFirstList";
import { useFixFirst } from "@/hooks/useFixFirst";

/** "Fix these first" list. With `limit`, shows the top entries and a link to the full page. */
export const FixFirstCard = ({ limit }: { limit?: number }) => {
  const { data, isLoading, error } = useFixFirst();
  const items = data?.items ?? [];
  const shown = limit ? items.slice(0, limit) : items;
  const exploited = items.filter((i) => i.tier === "now").length;

  return (
    <section className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex items-center justify-between gap-4 border-b border-border p-6">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-severity-critical/10">
            <Flame className="h-5 w-5 text-severity-critical" />
          </div>
          <div>
            <h2 className="font-display text-lg font-semibold text-foreground">{limit ? "Fix these first" : "Programs to update"}</h2>
            <p className="text-sm text-muted-foreground">
              {items.length > 0
                ? `${items.length} program${items.length === 1 ? "" : "s"} to update, ${exploited} with known-exploited vulnerabilities`
                : "Programs with vulnerabilities that attackers have used or are likely to use"}
            </p>
          </div>
        </div>
        {limit && items.length > limit && (
          <Link to="/fix-first">
            <Button variant="outline" size="sm">View all {items.length}</Button>
          </Link>
        )}
      </div>

      {data && !data.ready && (
        <p className="border-b border-border bg-muted/50 px-6 py-3 text-sm text-muted-foreground">
          Exploit data is still being downloaded, so this list is incomplete. It usually arrives within 5 minutes of an install or upgrade.
        </p>
      )}
      {isLoading ? (
        <div className="flex justify-center p-8"><Loader2 className="h-6 w-6 animate-spin text-accent" /></div>
      ) : error ? (
        <p className="p-6 text-sm text-destructive">Could not load this list: {(error as Error).message}</p>
      ) : shown.length > 0 ? (
        <FixFirstList items={shown} />
      ) : (
        data?.ready && (
          <p className="p-6 text-sm text-muted-foreground">
            Nothing urgent. None of the vulnerabilities found so far is known to be exploited or likely to be soon.
          </p>
        )
      )}
      {data?.dataDate && (
        <p className="border-t border-border px-6 py-3 text-xs text-muted-foreground">
          Sources: <a href="https://www.cisa.gov/known-exploited-vulnerabilities-catalog" target="_blank" rel="noopener noreferrer" className="hover:underline">CISA KEV</a>{" "}
          and <a href="https://www.first.org/epss/" target="_blank" rel="noopener noreferrer" className="hover:underline">EPSS by FIRST</a>, scores of {data.dataDate}.
        </p>
      )}
    </section>
  );
};
