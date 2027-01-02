import { useState } from "react";
import { ExploitedBadge } from "@/components/ExploitBadges";
import { OsUpdateBadge } from "@/components/OsUpdateBadge";
import { Button } from "@/components/ui/button";
import { useMissingOsCves } from "@/hooks/useOsUpdates";
import { type OsUpdate, osUpdateDetail } from "@/lib/osUpdates";

const SHOWN = 20;

/** The state of Windows or macOS updates on one PC, with the CVEs that the missing ones fix. */
export const MissingOsUpdates = ({ update }: { update: OsUpdate }) => {
  const [all, setAll] = useState(false);
  const { data: cves = [], isError } = useMissingOsCves(update.agent_id, update.cves > 0);
  return (
    <section className="rounded-lg border border-border bg-background">
      <div className="space-y-1 p-4">
        <OsUpdateBadge update={update} />
        <p className="text-sm text-foreground">{osUpdateDetail(update)}</p>
        {update.cves > 0 && (
          <p className="text-xs text-muted-foreground">These CVEs are not part of the vulnerability counts. Installing the latest system update fixes them all.</p>
        )}
        {isError && <p className="text-xs text-destructive">The list of CVEs could not be loaded.</p>}
      </div>
      {cves.length > 0 && (
        <ul className="divide-y divide-border border-t border-border">
          {(all ? cves : cves.slice(0, SHOWN)).map((c) => (
            <li key={c.cve_id} className="px-4 py-2 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <a href={`https://nvd.nist.gov/vuln/detail/${c.cve_id}`} target="_blank" rel="noopener noreferrer" className="font-medium text-accent hover:underline">{c.cve_id}</a>
                <span className="text-xs text-muted-foreground">
                  {[c.severity && c.severity[0].toUpperCase() + c.severity.slice(1).toLowerCase(), c.cvss_score != null && `CVSS ${c.cvss_score}`, `fixed in ${c.fixed_in}`].filter(Boolean).join(" · ")}
                </span>
                {c.kev && <ExploitedBadge ransomware={c.kev_ransomware} />}
              </div>
              <p className="line-clamp-2 text-xs text-muted-foreground">{c.description}</p>
            </li>
          ))}
        </ul>
      )}
      {!all && cves.length > SHOWN && (
        <div className="border-t border-border p-2 text-center">
          <Button variant="ghost" size="sm" onClick={() => setAll(true)}>Show all {cves.length}</Button>
        </div>
      )}
    </section>
  );
};
