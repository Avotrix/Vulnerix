// send-email: "Mail Me" advisory mails, contact form and demo request mails.
//
// Provider (same rule as send-notifications and send-auth-email):
//   MS_TENANT_ID + MS_CLIENT_ID + MS_CLIENT_SECRET set -> Microsoft Graph, sent as SMTP_FROM_EMAIL
//   otherwise -> SMTP (SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASS); port 465 = implicit TLS, else STARTTLS.
//
// Who may receive mail:
//   body.kind = "contact" (contact form, demo request): only CONTACT_TO (default SMTP_FROM_EMAIL),
//     without login, rate limited. The mail is rebuilt here as plain text: HTML removed,
//     links broken (hxxps://example[.]com), fixed subject, "sender not verified" notice.
//     A filled hidden "website" field (honeypot) is dropped silently.
//   body.kind = "advisory" + result_id ("Mail Me"): logged-in user only. The mail is built
//     here from the database row of that user and goes to the tech stack mail list.
//   Anything else is refused.
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import nodemailer from "npm:nodemailer";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const MAX_RECIPIENTS = 20;
const MAX_SUBJECT = 300;
const MAX_HTML = 200_000;
// Simple in-memory limits (per edge worker). Enough to stop scripted abuse.
const hits = new Map<string, number[]>();
function limited(key: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  const list = (hits.get(key) || []).filter((t) => now - t < windowMs);
  list.push(now);
  hits.set(key, list);
  return list.length > max;
}

function hasGraphCreds(): boolean {
  return !!(Deno.env.get("MS_TENANT_ID") && Deno.env.get("MS_CLIENT_ID") && Deno.env.get("MS_CLIENT_SECRET"));
}
async function getGraphToken(): Promise<string> {
  const res = await fetch(`https://login.microsoftonline.com/${Deno.env.get("MS_TENANT_ID")}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: Deno.env.get("MS_CLIENT_ID")!,
      client_secret: Deno.env.get("MS_CLIENT_SECRET")!,
      scope: "https://graph.microsoft.com/.default",
      grant_type: "client_credentials",
    }).toString(),
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) throw new Error(`Failed to get Graph token (${res.status})`);
  return data.access_token as string;
}
async function deliver(fromEmail: string, to: string[], subject: string, html: string, asText = false): Promise<string> {
  if (hasGraphCreds()) {
    const token = await getGraphToken();
    const r = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(fromEmail)}/sendMail`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        message: { subject, body: { contentType: asText ? "Text" : "HTML", content: html }, toRecipients: to.map((address) => ({ emailAddress: { address } })) },
        saveToSentItems: true,
      }),
    });
    if (r.status !== 202) throw new Error(`Graph sendMail failed (${r.status})`);
    return "microsoft-graph";
  }
  const smtpUser = Deno.env.get("SMTP_USER");
  const smtpPass = Deno.env.get("SMTP_PASS");
  if (!smtpUser || !smtpPass) throw new Error("No email provider configured: set MS_* (Graph) or SMTP_* (SMTP)");
  const port = parseInt(Deno.env.get("SMTP_PORT") || "587");
  const transporter = nodemailer.createTransport({
    host: Deno.env.get("SMTP_HOST") || "smtp.gmail.com",
    port,
    secure: port === 465,
    auth: { user: smtpUser, pass: smtpPass },
    tls: Deno.env.get("SMTP_TLS_INSECURE") === "true" ? { rejectUnauthorized: false } : undefined,
  });
  await transporter.sendMail(asText ? { from: fromEmail, to: to.join(","), subject, text: html } : { from: fromEmail, to: to.join(","), subject, html });
  return "smtp";
}

// Website form text: drop all HTML, decode basic entities, break links so nothing is clickable.
function formText(html: string): string {
  let t = html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<\/(tr|p|div|h[1-6]|li)>|<br\s*\/?>/gi, "\n")
    .replace(/<\/td>/gi, "  ")
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
  t = t.replace(/<[^>]*>/g, "").replace(/[<>]/g, "");
  t = t.replace(/\b(h)(t)(t)(p)(s?):\/\//gi, "hxxp$5://")
    .replace(/\bwww\./gi, "www[.]")
    .replace(/\b([a-z0-9-]+)\.(com|net|org|in|io|co|info|biz|xyz|app|dev|me|ru|cn|top|site|online|link|ly)\b/gi, "$1[.]$2");
  return t.split("\n").map((l) => l.replace(/[ \t]+/g, " ").trim()).filter(Boolean).join("\n").slice(0, 5000);
}

const emailRe = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;
const splitList = (v: unknown) =>
  String(v ?? "").split(/[,;\s]+/).map((e) => e.trim().toLowerCase()).filter(Boolean);

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json(405, { error: "method not allowed" });
  try {
    const body = await req.json().catch(() => ({}));
    const subject = String(body?.subject ?? "").slice(0, MAX_SUBJECT);
    const html = String(body?.html ?? "");
    if (html.length > MAX_HTML) return json(413, { error: "message too large" });

    const fromEmail = Deno.env.get("SMTP_FROM_EMAIL") || Deno.env.get("SMTP_USER") || "";
    if (!fromEmail) return json(500, { error: "SMTP_FROM_EMAIL is not set" });
    const contactTo = splitList(Deno.env.get("CONTACT_TO") || fromEmail).filter((e) => emailRe.test(e));
    const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "unknown";

    // Hidden "website" field: people never fill it, scripts do. Pretend success, send nothing.
    if (String(body?.website ?? "").trim() !== "") return json(200, { success: true });

    // Contact form / demo request: fixed internal recipients only.
    if (body?.kind === "contact") {
      if (!subject || !html) return json(400, { error: "subject and html are required" });
      if (limited(`ip:${ip}`, 5, 10 * 60_000)) return json(429, { error: "too many requests, try again later" });
      if (limited("contact:all", 30, 60 * 60_000)) return json(429, { error: "too many requests, try again later" });
      if (contactTo.length === 0) return json(500, { error: "CONTACT_TO is not set" });
      const kindLabel = /demo/i.test(subject) ? "Demo request" : "Contact message";
      const text = "Sent from the Vulnerix website form. Sender is NOT verified. Links are disabled.\n\n" + formText(html);
      const provider = await deliver(fromEmail, contactTo, `[Vulnerix website form] ${kindLabel}`, text, true);
      console.log(`[send-email] contact mail sent via ${provider}`);
      return json(200, { success: true, provider });
    }

    // Everything else: logged-in user, own recipients only.
    const authHeader = req.headers.get("Authorization") || "";
    const url = Deno.env.get("SUPABASE_URL")!;
    const anon = Deno.env.get("SUPABASE_ANON_KEY")!;
    const userClient = createClient(url, anon, { global: { headers: { Authorization: authHeader } } });
    const { data: { user } } = await userClient.auth.getUser();
    if (!user?.email) return json(401, { error: "login required" });
    // Only "Mail Me" on an advisory is allowed for logged-in users. The mail is built here from the database.
    if (body?.kind !== "advisory" || !body?.result_id) return json(400, { error: "unsupported request" });
    if (limited(`user:${user.id}`, 30, 10 * 60_000)) return json(429, { error: "too many requests, try again later" });

    const service = createClient(url, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: r, error: rErr } = await service.from("tech_stack_results")
      .select("id, vendor, product_name, version, email_id, cve_match, severity_cve, cert_in, severity_cert_in, description, cvss_score, last_modified, created_at, reference_url, attack_vector")
      .eq("id", String(body.result_id)).eq("email_id", user.email).maybeSingle();
    if (rErr) throw new Error(`advisory lookup failed: ${rErr.message}`);
    if (!r) return json(404, { error: "advisory not found" });

    // Recipients: the tech stack mail list for this vendor (same rule as the web page), else the user.
    const { data: stacks } = await service.from("tech_stack").select("vendor, email_id, email_list").eq("email_id", user.email);
    const stack = (stacks || []).find((s: any) => String(s.vendor || "").toLowerCase() === String(r.vendor || "").toLowerCase());
    let requested = [...new Set(splitList(stack ? (stack.email_list || stack.email_id) : user.email))].filter((e) => emailRe.test(e));
    if (requested.length === 0) requested = [user.email.toLowerCase()];
    requested = requested.slice(0, MAX_RECIPIENTS);

    const esc = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    const cap = (s: unknown) => { const v = String(s ?? ""); return v ? v.charAt(0).toUpperCase() + v.slice(1).toLowerCase() : ""; };
    const cveId = String(r.cve_match || "");
    const sev = cap(r.severity_cve || r.severity_cert_in) || "N/A";
    const cvss = r.cvss_score != null ? Number(r.cvss_score) :
      ({ critical: 9.0, high: 7.5, medium: 5.0 } as Record<string, number>)[String(r.severity_cve || "").toLowerCase()] ?? 3.0;
    const safeRef = (u: unknown) => /^https:\/\/(www\.)?(nvd\.nist\.gov|cert-in\.org\.in)(\/|$)/i.test(String(u ?? "")) ? String(u) : "";
    const ref = /^CVE-\d{4}-\d+$/i.test(cveId) ? `https://nvd.nist.gov/vuln/detail/${cveId}` : safeRef(r.reference_url);
    const desc = r.description || `${r.vendor || "Unknown"} ${r.product_name || "Product"} ${r.version || ""}`.trim();
    const title = cveId || String(r.cert_in || "Advisory");
    const mailHtml = `
            <div style="font-family: sans-serif; max-width: 600px; margin: 0 auto;">
              <h2 style="color: #dc2626;">&#9888; Vulnerability Advisory</h2>
              <table style="width: 100%; border-collapse: collapse;">
                <tr><td style="padding: 8px; font-weight: bold;">CVE ID</td><td style="padding: 8px;">${esc(cveId)}</td></tr>
                <tr style="background: #f9fafb;"><td style="padding: 8px; font-weight: bold;">Severity</td><td style="padding: 8px;">${esc(sev)}</td></tr>
                <tr><td style="padding: 8px; font-weight: bold;">CVSS Score</td><td style="padding: 8px;">${esc(cvss || "N/A")}</td></tr>
                <tr style="background: #f9fafb;"><td style="padding: 8px; font-weight: bold;">Vendor / Product</td><td style="padding: 8px;">${esc(r.vendor || "Unknown")} / ${esc(r.product_name || "Unknown")}</td></tr>
                <tr><td style="padding: 8px; font-weight: bold;">Version</td><td style="padding: 8px;">${esc(r.version || "N/A")}</td></tr>
                <tr style="background: #f9fafb;"><td style="padding: 8px; font-weight: bold;">Attack Vector</td><td style="padding: 8px;">${esc(r.attack_vector || "N/A")}</td></tr>
                <tr><td style="padding: 8px; font-weight: bold;">Date</td><td style="padding: 8px;">${esc(r.last_modified || r.created_at || "N/A")}</td></tr>
              </table>
              <h3>Description</h3>
              <p style="color: #374151;">${esc(desc)}</p>
              ${ref ? `<p><a href="${esc(ref)}" style="color: #2563eb;">View Full Reference &rarr;</a></p>` : ""}
              <hr />
              <p style="color: #6b7280; font-size: 12px;">Sent via Vulnerix Dashboard</p>
            </div>
          `;
    const provider = await deliver(fromEmail, requested, `Vulnerability Alert: ${title}`, mailHtml);
    console.log(`[send-email] advisory mail sent via ${provider} to ${requested.length} recipient(s)`);
    return json(200, { success: true, provider });
  } catch (error) {
    console.error("[send-email] ERROR:", (error as Error).message);
    return json(500, { error: (error as Error).message });
  }
});
