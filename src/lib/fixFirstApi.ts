import { supabase } from "@/integrations/supabase/client";
import { type FixFirstItem, type FixFirstRow, groupFixFirst, MIN_EPSS, type ThreatIntel } from "@/lib/fixFirst";

// The generated types don't include these functions, as in assetsApi.ts.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;
// PostgREST returns at most 1000 rows per call.
const PAGE = 1000;

export interface FixFirstData {
  items: FixFirstItem[];
  /** False until both feeds have been downloaded once. */
  ready: boolean;
  /** Date of the EPSS scores. */
  dataDate: string | null;
}

export const fixFirstApi = {
  async load(): Promise<FixFirstData> {
    const rows: FixFirstRow[] = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await db.rpc("fix_first_candidates", { p_min_epss: MIN_EPSS }).range(from, from + PAGE - 1);
      if (error) throw new Error(error.message);
      rows.push(...data);
      if (data.length < PAGE) break;
    }
    const { data: sources, error } = await db.from("threat_intel_sources").select("source,data_date,updated_at");
    if (error) throw new Error(error.message);
    return {
      items: groupFixFirst(rows),
      ready: ["kev", "epss"].every((s) => sources.some((x: { source: string; updated_at: string | null }) => x.source === s && x.updated_at)),
      dataDate: sources.find((x: { source: string }) => x.source === "epss")?.data_date ?? null,
    };
  },

  /** Exploit data by CVE ID, for labels. */
  async intelFor(cveIds: string[]): Promise<Map<string, ThreatIntel>> {
    const ids = [...new Set(cveIds)];
    const out = new Map<string, ThreatIntel>();
    for (let i = 0; i < ids.length; i += PAGE) {
      const { data, error } = await db.rpc("cve_threat_intel_for", { p_cve_ids: ids.slice(i, i + PAGE) });
      if (error) throw new Error(error.message);
      for (const row of data as ThreatIntel[]) out.set(row.cve_id, row);
    }
    return out;
  },
};
