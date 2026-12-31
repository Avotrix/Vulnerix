// Pure helpers for the Excel report downloads (no database or browser access, so they are unit-tested).

/** Excel refuses cells longer than this. */
export const MAX_CELL_CHARS = 32767;
/** Budget for one "CVE IDs" cell, kept under the Excel limit. */
export const CVE_CELL_CHARS = 32000;

export const LINUX_NOTE = "Linux: the distribution may already have patched this version (backported fix). Check the distribution advisory.";

const SEV_RANK: Record<string, number> = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };
export const sevRank = (s?: string | null): number => SEV_RANK[(s || "").trim().toUpperCase()] ?? 0;

/**
 * Cell value safe to write: text starting with = + - @ (or tab / CR) is read as a formula by
 * Excel and other spreadsheet apps, so it gets a leading apostrophe. Long text is cut to the cell limit.
 */
export const safeCell = (v: unknown): string | number | boolean | null => {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "boolean") return v;
  // Control characters (and lone surrogates / U+FFFE-FFFF) are illegal in the xlsx XML: Excel drops the whole sheet.
  // eslint-disable-next-line no-control-regex
  let s = String(v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "");
  if (s === "") return null;
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return s.length > MAX_CELL_CHARS ? s.slice(0, MAX_CELL_CHARS - 3) + "..." : s;
};

/** Joins items with ", " into as few strings as possible, each at most `max` characters. */
export const chunkJoin = (items: string[], max = CVE_CELL_CHARS, sep = ", "): string[] => {
  const out: string[] = [];
  let cur = "";
  for (const it of items) {
    const next = cur ? cur + sep + it : it;
    if (cur && next.length > max) {
      out.push(cur);
      cur = it;
    } else cur = next;
  }
  if (cur) out.push(cur);
  return out;
};

export interface VulnLike {
  software_name: string;
  version: string;
  vendor: string | null;
  product: string | null;
  cve_match: string | null;
  severity: string | null;
  cvss_score: number | null;
}

export interface VulnGroup {
  software_name: string;
  version: string;
  vendor: string | null;
  product: string | null;
  cves: string[];
  severity: string | null;
  cvss: number | null;
}

/** One group per program + version + vendor + product, with its distinct CVE IDs sorted, the highest severity and CVSS. */
export const groupVulns = (vulns: VulnLike[]): VulnGroup[] => {
  const groups = new Map<string, VulnGroup & { set: Set<string> }>();
  for (const v of vulns) {
    if (!v.cve_match) continue;
    const key = [v.software_name, v.version, v.vendor || "", v.product || ""].join("\u0000");
    let g = groups.get(key);
    if (!g) {
      g = { software_name: v.software_name, version: v.version, vendor: v.vendor, product: v.product, cves: [], severity: null, cvss: null, set: new Set() };
      groups.set(key, g);
    }
    g.set.add(v.cve_match);
    if (sevRank(v.severity) > sevRank(g.severity)) g.severity = v.severity;
    if (v.cvss_score !== null && v.cvss_score !== undefined && (g.cvss === null || v.cvss_score > g.cvss)) g.cvss = v.cvss_score;
  }
  return [...groups.values()]
    .map(({ set, ...g }) => ({ ...g, cves: [...set].sort((a, b) => a.localeCompare(b, "en", { numeric: true })) }))
    .sort((a, b) => (b.cvss ?? -1) - (a.cvss ?? -1) || a.software_name.localeCompare(b.software_name));
};

/** Counts of distinct CVE IDs per severity (unknown severities are counted as "other"). */
export const severityCounts = (vulns: VulnLike[]) => {
  const seen = new Map<string, string>();
  for (const v of vulns) if (v.cve_match && sevRank(v.severity) >= sevRank(seen.get(v.cve_match))) seen.set(v.cve_match, (v.severity || "").toUpperCase());
  const c = { total: seen.size, critical: 0, high: 0, medium: 0, low: 0, other: 0 };
  for (const s of seen.values()) {
    if (s === "CRITICAL") c.critical++;
    else if (s === "HIGH") c.high++;
    else if (s === "MEDIUM") c.medium++;
    else if (s === "LOW") c.low++;
    else c.other++;
  }
  return c;
};

/** File-name safe text. */
export const fileSafe = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "report";

/** Local date-time for file names, e.g. 2026-12-29_1530. */
export const fileStamp = (d = new Date()) => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
};
