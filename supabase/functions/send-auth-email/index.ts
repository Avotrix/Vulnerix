// send-auth-email: Supabase Auth "Send Email" hook -> Microsoft Graph, or SMTP when MS_* are not set.
// GoTrue calls this instead of sending mail itself, so reset / signup mail leaves from the
// same sender mailbox (SMTP_FROM_EMAIL) as send-email and send-notifications.
// Signup mail carries only the 6-digit code (the web app asks for it); reset mail only the link.
// With LOGIN_EMAIL_CODE=true the login mail ("magiclink") carries the 6-digit login code instead of a link.
//
// Security: every request must carry a valid Standard Webhooks signature made with
// SEND_EMAIL_HOOK_SECRET. Unsigned or wrongly signed requests are rejected, so
// nobody can use this endpoint to send mail from the support mailbox.
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import nodemailer from "npm:nodemailer";

const enc = new TextEncoder();
const b64d = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64e = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b)));
const esc = (s: unknown) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c] as string));
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const maskEmail = (e: string) => (e && e.includes("@") ? e[0] + "***@" + e.split("@")[1] : "<none>");

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

// Standard Webhooks verification: HMAC-SHA256 over "<id>.<timestamp>.<body>".
async function verifySignature(raw: string, headers: Headers): Promise<boolean> {
  const secrets = (Deno.env.get("SEND_EMAIL_HOOK_SECRET") || "").split("|");
  const id = headers.get("webhook-id");
  const ts = headers.get("webhook-timestamp");
  const sigHeader = headers.get("webhook-signature");
  if (!id || !ts || !sigHeader) return false;
  const tsNum = Number(ts);
  if (!Number.isFinite(tsNum) || Math.abs(Date.now() / 1000 - tsNum) > 300) return false;
  const given = sigHeader.split(" ").map((p) => p.trim()).filter((p) => p.startsWith("v1,")).map((p) => p.slice(3));
  const content = enc.encode(`${id}.${ts}.${raw}`);
  for (const s of secrets) {
    const secret = s.trim().replace(/^v1,whsec_/, "");
    if (!secret) continue;
    let keyBytes: Uint8Array;
    try { keyBytes = b64d(secret); } catch { continue; }
    const key = await crypto.subtle.importKey("raw", keyBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    const expected = b64e(await crypto.subtle.sign("HMAC", key, content));
    for (const g of given) if (timingSafeEqual(g, expected)) return true;
  }
  return false;
}

async function getGraphToken(): Promise<string> {
  const tenantId = Deno.env.get("MS_TENANT_ID");
  const clientId = Deno.env.get("MS_CLIENT_ID");
  const clientSecret = Deno.env.get("MS_CLIENT_SECRET");
  if (!tenantId || !clientId || !clientSecret) {
    throw new Error("Microsoft Graph credentials (MS_TENANT_ID / MS_CLIENT_ID / MS_CLIENT_SECRET) are missing");
  }
  const res = await fetch(`https://login.microsoftonline.com/${tenantId}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      scope: "https://graph.microsoft.com/.default",
      grant_type: "client_credentials",
    }).toString(),
  });
  const data = await res.json();
  if (!res.ok || !data.access_token) throw new Error(`Failed to get Graph token (${res.status})`);
  return data.access_token as string;
}

async function sendViaGraph(fromEmail: string, to: string, subject: string, html: string): Promise<void> {
  const token = await getGraphToken();
  const res = await fetch(`https://graph.microsoft.com/v1.0/users/${encodeURIComponent(fromEmail)}/sendMail`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    // saveToSentItems=false: reset links must not be stored in the shared mailbox.
    body: JSON.stringify({
      message: { subject, body: { contentType: "HTML", content: html }, toRecipients: [{ emailAddress: { address: to } }] },
      saveToSentItems: false,
    }),
  });
  if (res.status !== 202) throw new Error(`Graph sendMail failed (${res.status})`);
}

function hasGraph(): boolean {
  return !!(Deno.env.get("MS_TENANT_ID") && Deno.env.get("MS_CLIENT_ID") && Deno.env.get("MS_CLIENT_SECRET"));
}

async function sendViaSmtp(fromEmail: string, to: string, subject: string, html: string): Promise<void> {
  const user = Deno.env.get("SMTP_USER");
  const pass = Deno.env.get("SMTP_PASS");
  if (!user || !pass) throw new Error("No mail provider configured: set MS_* (Graph) or SMTP_* (SMTP)");
  const port = parseInt(Deno.env.get("SMTP_PORT") || "587");
  const transporter = nodemailer.createTransport({
    host: Deno.env.get("SMTP_HOST") || "smtp.gmail.com",
    port,
    secure: port === 465,
    auth: { user, pass },
    tls: Deno.env.get("SMTP_TLS_INSECURE") === "true" ? { rejectUnauthorized: false } : undefined,
  });
  await transporter.sendMail({ from: fromEmail, to, subject, html });
}

function wrap(title: string, bodyHtml: string): string {
  return `<h2>${esc(title)}</h2>${bodyHtml}`;
}

function build(payload: any): { to: string; subject: string; html: string; linkPath: string } {
  const user = payload?.user || {};
  const d = payload?.email_data || {};
  const type: string = d.email_action_type;
  const base = Deno.env.get("API_EXTERNAL_URL") || d.site_url;
  if (!base) throw new Error("API_EXTERNAL_URL is not set");
  const verifyPath = Deno.env.get("AUTH_VERIFY_PATH") || "/auth/v1/verify";
  // Same link GoTrue builds itself: API_EXTERNAL_URL + /auth/v1/verify (keeps any path prefix like /supabase-api).
  // Newer Supabase .env files put /auth/v1 at the end of API_EXTERNAL_URL; strip it so it is not doubled.
  const root = base.replace(/\/+$/, "").replace(/\/auth\/v1$/, "");
  const u = new URL(root + verifyPath);
  u.searchParams.set("token", d.token_hash || "");
  u.searchParams.set("type", type);
  u.searchParams.set("redirect_to", d.redirect_to || d.site_url || "");
  const link = esc(u.toString());
  const code = esc(d.token);
  const to = user.email as string;
  if (!to) throw new Error("payload has no user.email");
  const codeLine = ""; // reset and magic link mails carry the link only
  switch (type) {
    case "recovery":
      return { to, subject: "Reset Your Password", linkPath: u.pathname, html: wrap("Reset password", `<p>Follow this link to reset the password for your user:</p><p><a href="${link}">Reset password</a></p>${codeLine}`) };
    case "signup":
      return { to, subject: "Your Vulnerix verification code", linkPath: "", html: wrap("Verify your email", `<p>Your Vulnerix verification code is:</p><p style="font-size:28px;font-weight:bold;letter-spacing:6px;">${code}</p><p>It is valid for 10 minutes. If you did not sign up for Vulnerix, ignore this email.</p>`) };
    case "invite":
      return { to, subject: "You have been invited", linkPath: u.pathname, html: wrap("You have been invited", `<p>You have been invited to create a user. Follow this link to accept the invite:</p><p><a href="${link}">Accept the invite</a></p>`) };
    case "magiclink":
      if ((Deno.env.get("LOGIN_EMAIL_CODE") || "").trim().toLowerCase() === "true") {
        return { to, subject: "Your Vulnerix login code", linkPath: "", html: wrap("Login code", `<p>Your Vulnerix login code is:</p><p style="font-size:28px;font-weight:bold;letter-spacing:6px;">${code}</p><p>It is valid for 10 minutes. If you did not try to log in, change your password.</p>`) };
      }
      return { to, subject: "Your Magic Link", linkPath: u.pathname, html: wrap("Magic Link", `<p>Follow this link to log in:</p><p><a href="${link}">Log In</a></p>${codeLine}`) };
    case "reauthentication":
      return { to, subject: "Confirm reauthentication", linkPath: "", html: wrap("Confirm reauthentication", `<p>Enter the code: ${code}</p>`) };
    default:
      // email_change and any future type: refuse instead of sending a wrong link.
      throw new Error(`unsupported email_action_type: ${type}`);
  }
}

serve(async (req) => {
  if (req.method !== "POST") return json(405, { error: { http_code: 405, message: "method not allowed" } });
  const raw = await req.text();
  if (!(await verifySignature(raw, req.headers))) {
    console.error("[send-auth-email] rejected: invalid or missing signature");
    return json(401, { error: { http_code: 401, message: "invalid signature" } });
  }
  try {
    const payload = JSON.parse(raw);
    const m = build(payload);
    const fromEmail = Deno.env.get("SMTP_FROM_EMAIL") || Deno.env.get("SMTP_ADMIN_EMAIL");
    if (!fromEmail) throw new Error("SMTP_FROM_EMAIL is not set");
    // Only after a valid signature: dry run returns what would be sent, sends nothing.
    if (req.headers.get("x-dry-run")) {
      return json(200, { dry_run: true, provider: hasGraph() ? "microsoft-graph" : "smtp", from_domain: fromEmail.split("@")[1], to: maskEmail(m.to), subject: m.subject, link_path: m.linkPath });
    }
    const provider = hasGraph() ? "microsoft-graph" : "smtp";
    if (provider === "microsoft-graph") await sendViaGraph(fromEmail, m.to, m.subject, m.html);
    else await sendViaSmtp(fromEmail, m.to, m.subject, m.html);
    console.log(`[send-auth-email] sent type=${payload?.email_data?.email_action_type} to=${maskEmail(m.to)} via ${provider}`);
    return json(200, {});
  } catch (e) {
    console.error("[send-auth-email] ERROR:", (e as Error).message);
    return json(500, { error: { http_code: 500, message: (e as Error).message } });
  }
});
