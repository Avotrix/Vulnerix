// State of the NVD and CERT-In downloads, for admins. Rules: SQL function download_health.
import { useQuery } from "@tanstack/react-query";
import { useAdmin } from "@/contexts/AdminContext";
import { supabase } from "@/integrations/supabase/client";

export interface Download {
  source: "nvd" | "cert_in";
  state: "ok" | "failed" | "overdue" | "off";
  problem: string | null;
  /** Last complete download. */
  ok_at: string | null;
  /** Last run, good or bad. */
  finished_at: string | null;
}

export const DOWNLOAD_NAMES: Record<Download["source"], string> = { nvd: "CVE download (NVD)", cert_in: "CERT-In download" };

export const loadDownloads = async (): Promise<Download[]> => {
  // The generated types don't include this function, as in assetsApi.ts.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc("download_health");
  if (error) throw new Error(error.message);
  return data;
};

/** Empty for everyone who is not an admin. */
export const useDownloads = () => {
  const { isAdminAuthenticated } = useAdmin();
  return useQuery({ queryKey: ["downloads"], queryFn: loadDownloads, enabled: isAdminAuthenticated, refetchInterval: 5 * 60_000 });
};

export const isProblem = (d: Download) => d.state === "failed" || d.state === "overdue";

export const formatIst = (t: string): string =>
  `${new Date(t).toLocaleString("en-GB", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })} IST`;

export const downloadText = (d: Download): string => {
  if (d.state === "off") return "Turned off in Admin settings";
  if (d.state === "failed") return d.problem ?? "The last download failed";
  if (d.state === "overdue") return d.finished_at ? `Has not run since ${formatIst(d.finished_at)}` : "Has not run yet";
  return d.ok_at ? `Complete, ${formatIst(d.ok_at)}` : "Waiting for the next scheduled run";
};
