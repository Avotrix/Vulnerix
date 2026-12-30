// "Fix these first": ranks CVEs by real-world exploitation instead of severity alone.
//   now   in CISA's Known Exploited Vulnerabilities catalog (KEV): used in real attacks.
//   soon  EPSS gives it a 10% or higher chance of being exploited in the next 30 days,
//         or it is critical and has no EPSS score yet.
// Data: threat_intel.py. Candidates: SQL function fix_first_candidates (same rules).
export const MIN_EPSS = 0.1;
export const CRITICAL_CVSS = 9;

export type Tier = "now" | "soon";

export interface ThreatIntel {
  cve_id: string;
  kev: boolean;
  kev_date_added: string | null;
  kev_due_date: string | null;
  kev_ransomware: boolean;
  epss: number | null;
}

export interface AffectedAsset {
  id: string;
  hostname: string;
}

/** One CVE in one program version, as returned by fix_first_candidates. */
export interface FixFirstRow extends ThreatIntel {
  source: "tech_stack" | "asset";
  vendor: string | null;
  product: string;
  version: string;
  severity: string | null;
  cvss_score: number | null;
  cert_in: string | null;
  assets: AffectedAsset[];
}

/** One program version to update, with every CVE that makes it urgent. */
export interface FixFirstItem {
  key: string;
  source: FixFirstRow["source"];
  vendor: string | null;
  product: string;
  version: string;
  tier: Tier;
  kevCount: number;
  ransomware: boolean;
  maxEpss: number | null;
  cves: FixFirstRow[];
  assets: AffectedAsset[];
}

export const tierOf = (c: Pick<FixFirstRow, "kev" | "epss" | "cvss_score">): Tier | null => {
  if (c.kev) return "now";
  if (c.epss != null) return c.epss >= MIN_EPSS ? "soon" : null;
  return (c.cvss_score ?? 0) >= CRITICAL_CVSS ? "soon" : null;
};

const byUrgency = (a: FixFirstRow, b: FixFirstRow) =>
  Number(b.kev) - Number(a.kev) ||
  Number(b.kev_ransomware) - Number(a.kev_ransomware) ||
  (b.epss ?? 0) - (a.epss ?? 0) ||
  (b.cvss_score ?? 0) - (a.cvss_score ?? 0);

export const groupFixFirst = (rows: FixFirstRow[]): FixFirstItem[] => {
  const groups = new Map<string, FixFirstRow[]>();
  for (const r of rows) {
    if (!tierOf(r)) continue;
    const key = [r.source, r.vendor ?? "", r.product, r.version].join("|").toLowerCase();
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  const items = [...groups].map(([key, found]): FixFirstItem => {
    const cves = [...found].sort(byUrgency);
    const assets = new Map(cves.flatMap((c) => c.assets.map((a) => [a.id, a] as const)));
    const scores = cves.flatMap((c) => (c.epss == null ? [] : [c.epss]));
    const kevCount = cves.filter((c) => c.kev).length;
    return {
      key,
      source: cves[0].source,
      vendor: cves[0].vendor,
      product: cves[0].product,
      version: cves[0].version,
      tier: kevCount > 0 ? "now" : "soon",
      kevCount,
      ransomware: cves.some((c) => c.kev_ransomware),
      maxEpss: scores.length ? Math.max(...scores) : null,
      cves,
      assets: [...assets.values()].sort((a, b) => a.hostname.localeCompare(b.hostname)),
    };
  });
  return items.sort(
    (a, b) =>
      byUrgency(a.cves[0], b.cves[0]) ||
      b.assets.length - a.assets.length ||
      b.cves.length - a.cves.length ||
      a.product.localeCompare(b.product),
  );
};

export const formatEpss = (epss: number | null): string => {
  if (epss == null) return "not scored";
  if (epss < 0.01) return "<1%";
  if (epss > 0.99) return ">99%";
  return `${Math.round(epss * 100)}%`;
};
