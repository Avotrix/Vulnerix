// End-of-support labels. Data: support_dates.py (endoflife.date). Rules: SQL function support_status.
import { supabase } from "@/integrations/supabase/client";

// The generated types don't include these functions, as in assetsApi.ts.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;
const PAGE = 1000; // PostgREST returns at most 1000 rows per call

export interface Support {
  status: "ended" | "soon" | "supported";
  label: string;
  cycle: string;
  /** Last day of security updates; null when only "ended" or "supported" is known. */
  ends_on: string | null;
  /** The vendor's extended (mostly paid) support, while it lasts. */
  extended_until: string | null;
  link: string | null;
}

/** A tech stack product; status is null when there is no data for it. */
export type ProductSupport = { id: string; org_name: string | null; vendor: string; product: string; version: string | null } & (
  | Support
  | { [K in keyof Support]: null }
);
export type KnownSupport = Extract<ProductSupport, Support>;

export const rpcAll = async <T>(name: string, args: Record<string, unknown> = {}): Promise<T[]> => {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db.rpc(name, args).range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    rows.push(...data);
    if (data.length < PAGE) return rows;
  }
};

export const supportApi = {
  /** Empty until the data has been downloaded once. */
  techStack: () => rpcAll<ProductSupport>("tech_stack_support"),
  assetOs: () => rpcAll<Support & { agent_id: string }>("asset_os_support"),
  assetSoftware: (agentId: string) =>
    rpcAll<Support & { software_name: string; version: string }>("asset_software_support", { p_agent_id: agentId }),
};

export const needsAttention = (p: ProductSupport): p is KnownSupport => p.status === "ended" || p.status === "soon";

// The dates are plain calendar days, so they are read and shown in UTC.
export const formatDay = (day: string): string =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export const daysLeft = (day: string, now = new Date()): number =>
  Math.round((Date.parse(`${day}T00:00:00Z`) - Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())) / 86_400_000);

export const supportText = (s: Support, now = new Date()): string => {
  if (s.status === "ended") return s.ends_on ? `Support ended ${formatDay(s.ends_on)}` : "Support ended";
  if (s.status === "supported" || !s.ends_on) return s.ends_on ? `Supported until ${formatDay(s.ends_on)}` : "Supported";
  const days = daysLeft(s.ends_on, now);
  return days <= 0 ? "Support ends today" : `Support ends in ${days} day${days === 1 ? "" : "s"}`;
};
