// send-email: "Mail Me" advisory mails, contact form and demo request mails.
//
// Provider (same rule as send-notifications and send-auth-email):
//   MS_TENANT_ID + MS_CLIENT_ID + MS_CLIENT_SECRET set -> Microsoft Graph, sent as SMTP_FROM_EMAIL
//   otherwise -> SMTP (SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASS); port 465 = implicit TLS, else STARTTLS.
//
// Who may receive mail:
//   body.kind = "contact" (contact form, demo request): only CONTACT_TO (default SMTP_FROM_EMAIL),
//     without login, rate limited. The mail is rebuilt here from the text only: HTML removed,
//     links broken (hxxps://example[.]com), fixed subject, "sender not verified" notice.
//     A filled hidden "website" field (honeypot) is dropped silently.
//   body.kind = "advisory" + result_id ("Mail Me"): logged-in user only. The mail is built
//     here from the database row of that user and goes to the tech stack mail list.
//   Anything else is refused.
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { brand, button, deliver, details, esc, p } from "./mail.ts";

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
    const contactTo = ["support@avotrix.com"]; // fixed server-side, never taken from the request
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
      const mail = brand(kindLabel, p("Sent from the Vulnerix website form. <strong>Sender is NOT verified.</strong> Links are disabled.") +
        p(esc(formText(html)).replace(/\n/g, "<br>")));
      const provider = await deliver(fromEmail, contactTo, `[Vulnerix website form] ${kindLabel}`, mail, true);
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

    const cap = (s: unknown) => { const v = String(s ?? ""); return v ? v.charAt(0).toUpperCase() + v.slice(1).toLowerCase() : ""; };
    const cveId = String(r.cve_match || "");
    const sev = cap(r.severity_cve || r.severity_cert_in) || "N/A";
    const cvss = r.cvss_score != null ? Number(r.cvss_score) :
      ({ critical: 9.0, high: 7.5, medium: 5.0 } as Record<string, number>)[String(r.severity_cve || "").toLowerCase()] ?? 3.0;
    const safeRef = (u: unknown) => /^https:\/\/(www\.)?(nvd\.nist\.gov|cert-in\.org\.in)(\/|$)/i.test(String(u ?? "")) ? String(u) : "";
    const ref = /^CVE-\d{4}-\d+$/i.test(cveId) ? `https://nvd.nist.gov/vuln/detail/${cveId}` : safeRef(r.reference_url);
    const desc = r.description || `${r.vendor || "Unknown"} ${r.product_name || "Product"} ${r.version || ""}`.trim();
    const title = cveId || String(r.cert_in || "Advisory");
    const mailHtml = brand("Vulnerability advisory", details([
      ["CVE ID", esc(cveId || "N/A")],
      ...(r.cert_in ? [["CERT-In", esc(r.cert_in)] as [string, string]] : []),
      ["Severity", esc(sev)],
      ["CVSS score", esc(cvss || "N/A")],
      ["Vendor / Product", `${esc(r.vendor || "Unknown")} / ${esc(r.product_name || "Unknown")}`],
      ["Version", esc(r.version || "N/A")],
      ["Attack vector", esc(r.attack_vector || "N/A")],
      ["Date", esc(String(r.last_modified || r.created_at || "N/A").slice(0, 10))],
    ]) + p(esc(desc)) + (ref ? button(ref, "View full reference") : ""), { sub: title });
    const provider = await deliver(fromEmail, requested, `Vulnerix Alert: ${title}`, mailHtml, true);
    console.log(`[send-email] advisory mail sent via ${provider} to ${requested.length} recipient(s)`);
    return json(200, { success: true, provider });
  } catch (error) {
    console.error("[send-email] ERROR:", (error as Error).message);
    return json(500, { error: (error as Error).message });
  }
});


