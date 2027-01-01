// Mail to the admins when the NVD or CERT-In download failed, was incomplete or did not run.
// The database decides what to mail about and how often (claim_download_alerts, migration 20270103000000).
import { brand, button, details, esc, p } from "./mail.ts";

export interface DownloadProblem {
  source: "nvd" | "cert_in"; state: "failed" | "overdue"; problem: string | null;
  ok_at: string | null; finished_at: string | null; recipients: string[];
}

const NAMES = { nvd: "CVE download (NVD)", cert_in: "CERT-In download" };
const ist = (t: string | null) =>
  t ? new Date(t).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit", hour12: true }).replace(/\b[ap]m$/, (m) => m.toUpperCase()) + " IST" : null;

export function downloadAlert(rows: DownloadProblem[], siteUrl: string): { subject: string; html: string } {
  const names = rows.map((r) => NAMES[r.source]).join(" and ");
  const subject = `Action needed: ${names} ${rows.every((r) => r.state === "overdue") ? "did not run" : "incomplete"}`;
  const html = brand(
    "New vulnerabilities may be missing",
    p("Vulnerix could not complete a scheduled download. Until it works again, results and alert mails may not include the newest vulnerabilities.") +
      rows.map((r) => details([
        ["Download", esc(NAMES[r.source])],
        ["What happened", r.state === "overdue"
          ? `It has not run on time. ${r.finished_at ? `Last run: ${esc(ist(r.finished_at))}.` : "No run has been recorded yet."}`
          : esc(r.problem)],
        ["Last complete", esc(ist(r.ok_at) ?? "None recorded yet")],
      ])).join("") +
      p(rows.some((r) => r.state === "overdue")
        ? "<strong>What to do:</strong> check that the Vulnerix server is on and that its scheduled jobs run. The steps are in docs/operations.md, \"When a download fails\"."
        : "<strong>What to do:</strong> Vulnerix tries again at the next scheduled time and picks up what it missed. If this was a short outage, there is nothing to do. If it continues, see docs/operations.md, \"When a download fails\".") +
      p("The warning in Vulnerix disappears after the next complete download. While the problem lasts, you get this mail once a week.") +
      button(`${siteUrl}/admin/panel?tab=health`, "Open System Health"),
  );
  return { subject, html };
}

// deno-lint-ignore no-explicit-any
export async function sendDownloadAlerts(service: any, send: (to: string, subject: string, html: string) => Promise<unknown>): Promise<number> {
  // "supabase-mail" is the placeholder that configure_mail.py leaves while mail is off.
  const graph = Deno.env.get("MS_TENANT_ID") && Deno.env.get("MS_CLIENT_ID") && Deno.env.get("MS_CLIENT_SECRET");
  if (!Deno.env.get("SMTP_FROM_EMAIL") || (!graph && (Deno.env.get("SMTP_HOST") || "supabase-mail") === "supabase-mail")) return 0;

  const { data, error } = await service.rpc("claim_download_alerts");
  if (error) throw new Error(`claim_download_alerts: ${error.message}`);
  const rows = (data || []) as DownloadProblem[];
  if (rows.length === 0) return 0;

  const { subject, html } = downloadAlert(rows, (Deno.env.get("SITE_URL") || "http://localhost:8080").replace(/\/+$/, ""));
  let sent = 0;
  for (const to of rows[0].recipients) {
    try {
      await send(to, subject, html);
      sent++;
    } catch (e) {
      console.error("[send-notifications] download alert not sent:", (e as Error)?.message || e);
    }
  }
  if (sent === 0) {
    // Nobody was told: try again in an hour instead of in a week.
    const retry = new Date(Date.now() - (7 * 24 - 1) * 3_600_000).toISOString();
    await service.from("download_status").update({ alerted_at: retry }).in("source", rows.map((r) => r.source));
  }
  return sent;
}
