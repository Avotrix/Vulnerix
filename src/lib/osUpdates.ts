// Missing Windows and macOS updates. Rules and data: SQL function asset_os_updates.
import { formatDay, rpcAll } from "@/lib/support";

export type OsUpdateStatus = "up_to_date" | "available" | "overdue" | "unknown";

export interface OsUpdate {
  agent_id: string;
  status: OsUpdateStatus;
  /** Why the status is "unknown". */
  reason: "no_build" | "no_data" | "old_data" | "hotpatch" | null;
  installed: string | null;
  latest: string | null;
  /** When the first missed update came out. */
  since: string | null;
  /** CVEs the missing updates fix, and how many of them are used in real attacks. */
  cves: number;
  exploited: number;
}

export interface MissingOsCve {
  cve_id: string;
  fixed_in: string;
  released: string;
  severity: string | null;
  cvss_score: number | null;
  description: string | null;
  kev: boolean;
  kev_ransomware: boolean;
}

export const osUpdatesApi = {
  all: () => rpcAll<OsUpdate>("asset_os_updates"),
  missingCves: (agentId: string) => rpcAll<MissingOsCve>("asset_os_missing_cves", { p_agent_id: agentId }),
};

export const OS_UPDATE_LABEL: Record<OsUpdateStatus, string> = {
  overdue: "Update overdue",
  available: "Update available",
  up_to_date: "Up to date",
  unknown: "Can't tell",
};

const REASON: Record<NonNullable<OsUpdate["reason"]>, string> = {
  no_build: "The agent has not sent the full system version yet.",
  no_data: "There is no update data for this system version yet.",
  old_data: "The CVE download has not finished for a week, so a newer update may be missing here.",
  hotpatch: "This PC may use hotpatching (updates without a restart), which has its own build numbers.",
};

const count = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** One or two sentences behind the label. */
export const osUpdateDetail = (u: OsUpdate): string => {
  if (u.status === "unknown") return u.reason ? REASON[u.reason] : "";
  if (u.status === "up_to_date") return `Installed ${u.installed}. No newer security update is known.`;
  return (
    `Installed ${u.installed}, latest ${u.latest}. Missing since ${u.since ? formatDay(u.since) : "an unknown date"}. ` +
    `Fixes ${count(u.cves, "known CVE")}${u.exploited ? `, ${u.exploited} used in real attacks` : ""}.`
  );
};
