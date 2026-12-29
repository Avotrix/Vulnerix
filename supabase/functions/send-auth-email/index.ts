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
import { brand, button, codeBox, deliver, hasGraph, p } from "./mail.ts";

const enc = new TextEncoder();
const b64d = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const b64e = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b)));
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
  const link = u.toString();
  const code = d.token;
  const to = user.email as string;
  if (!to) throw new Error("payload has no user.email");
  switch (type) {
    case "recovery":
      return { to, subject: "Reset your Vulnerix password", linkPath: u.pathname, html: brand("Reset your password", p("We received a request to reset the password of your Vulnerix account.") + button(link, "Reset password") + p("If you did not ask for this, ignore this email. Your password stays the same.")) };
    case "signup":
      return { to, subject: "Your Vulnerix verification code", linkPath: "", html: brand("Verify your email", p("Your Vulnerix verification code is:") + codeBox(code) + p("It is valid for 10 minutes. If you did not sign up for Vulnerix, ignore this email.")) };
    case "invite":
      return { to, subject: "You have been invited to Vulnerix", linkPath: u.pathname, html: brand("You have been invited", p("You have been invited to create a Vulnerix account.") + button(link, "Accept the invite")) };
    case "magiclink":
      if ((Deno.env.get("LOGIN_EMAIL_CODE") || "").trim().toLowerCase() === "true") {
        return { to, subject: "Your Vulnerix login code", linkPath: "", html: brand("Your login code", p("Your Vulnerix login code is:") + codeBox(code) + p("It is valid for 10 minutes. If you did not try to log in, change your password.")) };
      }
      return { to, subject: "Your Vulnerix login link", linkPath: u.pathname, html: brand("Log in to Vulnerix", p("Use this button to log in to your Vulnerix account.") + button(link, "Log in") + p("If you did not ask for this, ignore this email.")) };
    case "reauthentication":
      return { to, subject: "Your Vulnerix confirmation code", linkPath: "", html: brand("Confirm it is you", p("Enter this code in Vulnerix to continue:") + codeBox(code)) };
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
    const provider = await deliver(fromEmail, [m.to], m.subject, m.html, false);
    console.log(`[send-auth-email] sent type=${payload?.email_data?.email_action_type} to=${maskEmail(m.to)} via ${provider}`);
    return json(200, {});
  } catch (e) {
    console.error("[send-auth-email] ERROR:", (e as Error).message);
    return json(500, { error: { http_code: 500, message: (e as Error).message } });
  }
});
