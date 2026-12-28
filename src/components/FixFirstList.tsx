import { Link } from "react-router-dom";
import { Monitor, Package } from "lucide-react";
import { EpssBadge, ExploitedBadge } from "@/components/ExploitBadges";
import type { FixFirstItem } from "@/lib/fixFirst";

const CVES_SHOWN = 5;
const ASSETS_SHOWN = 5;
const nvdUrl = (cve: string) => `https://nvd.nist.gov/vuln/detail/${encodeURIComponent(cve)}`;

const FixFirstEntry = ({ item }: { item: FixFirstItem }) => {
  const Icon = item.source === "asset" ? Monitor : Package;
  const certIn = [...new Set(item.cves.flatMap((c) => (c.cert_in ? [c.cert_in] : [])))];
  return (
    <li className="flex gap-4 p-4">
      <Icon className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-foreground">
            {item.vendor && item.vendor.toLowerCase() !== item.product.toLowerCase() ? `${item.vendor} ` : ""}
            {item.product}
          </span>
          {item.version && <span className="font-mono text-sm text-muted-foreground">{item.version}</span>}
          {item.kevCount > 0 && (
            <ExploitedBadge ransomware={item.ransomware} label={item.kevCount === 1 ? "Known exploited" : `${item.kevCount} known exploited`} />
          )}
          {item.maxEpss != null ? (
            <EpssBadge epss={item.maxEpss} />
          ) : (
            item.tier === "soon" && <span className="text-xs text-muted-foreground">Critical, exploit chance not scored yet</span>
          )}
        </div>
        <p className="text-sm text-muted-foreground">
          {item.cves.slice(0, CVES_SHOWN).map((c, i) => (
            <span key={c.cve_id}>
              {i > 0 && ", "}
              <a href={nvdUrl(c.cve_id)} target="_blank" rel="noopener noreferrer" className="font-mono text-accent hover:underline">
                {c.cve_id}
              </a>
            </span>
          ))}
          {item.cves.length > CVES_SHOWN && ` and ${item.cves.length - CVES_SHOWN} more`}
          {certIn.length > 0 && ` · CERT-In ${certIn.slice(0, 2).join(", ")}${certIn.length > 2 ? ` and ${certIn.length - 2} more` : ""}`}
        </p>
        <p className="text-xs text-muted-foreground">
          {item.source === "tech_stack" ? (
            <>
              In your <Link to="/tech-stack" className="text-accent hover:underline">tech stack</Link>
            </>
          ) : (
            <>
              On{" "}
              {item.assets.slice(0, ASSETS_SHOWN).map((a, i) => (
                <span key={a.id}>
                  {i > 0 && ", "}
                  <Link to={`/assets/${encodeURIComponent(a.id)}`} className="text-accent hover:underline">{a.hostname}</Link>
                </span>
              ))}
              {item.assets.length > ASSETS_SHOWN && ` and ${item.assets.length - ASSETS_SHOWN} more`}
            </>
          )}
        </p>
      </div>
    </li>
  );
};

export const FixFirstList = ({ items }: { items: FixFirstItem[] }) => (
  <ol className="divide-y divide-border">
    {items.map((item) => (
      <FixFirstEntry key={item.key} item={item} />
    ))}
  </ol>
);
