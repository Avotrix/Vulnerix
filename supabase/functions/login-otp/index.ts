// login-otp: password check + 6-digit email code on every login. Used only when LOGIN_EMAIL_CODE=true
// in the Supabase .env; otherwise it refuses and the web app logs in with the password alone.
// It checks the password against Auth (internal URL), throws that session away and mails a one-time
// code. The browser then calls verifyOtp({ type: "email" }) to get the session.
// The code only protects accounts if the reverse proxy blocks the public password login
// (/auth/v1/token?grant_type=password) and /auth/v1/otp: see docs/security.md, "Login by emailed code".
// Emergency: if the code mail cannot be sent (mail provider down), an admin may log in with the
// password alone, at most 2 times per day (IST). Every such login is written to admin_audit_logs.
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const ENABLED = (Deno.env.get("LOGIN_EMAIL_CODE") || "").trim().toLowerCase() === "true";
const AUTH = (Deno.env.get("SUPABASE_URL") || "http://kong:8000").replace(/\/+$/, "") + "/auth/v1";
const ANON = Deno.env.get("SUPABASE_ANON_KEY") || "";
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
const BYPASS_PER_DAY = 2;

const allowed = [
  ...(Deno.env.get("EXTRA_ALLOWED_ORIGINS") || "").split(","),
  Deno.env.get("SITE_URL") || "",
].map((s) => s.trim().replace(/\/+$/, "")).filter(Boolean);

function cors(req: Request): Record<string, string> {
  const o = req.headers.get("origin") || "";
  return {
    "Access-Control-Allow-Origin": allowed.includes(o) ? o : (allowed[0] || "null"),
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}

const maskEmail = (e: string) => (e.includes("@") ? e[0] + "***@" + e.split("@")[1] : "<none>");

function authHeaders(extra: Record<string, string> = {}) {
  return { apikey: ANON, "Content-Type": "application/json", ...extra };
}

// The sign-in that the database recorded for the password check (session_id is a claim of the access token).
function sessionId(accessToken: string): string {
  try { return JSON.parse(atob(accessToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).session_id || ""; } catch { return ""; }
}

// Ends the session of the password check. Nobody signed in with it, so it gets no sign-in alert mail either.
async function logout(service: any, accessToken: string) {
  const sid = sessionId(accessToken);
  if (sid) await service.from("login_alerts").delete().eq("session_id", sid);
  try {
    await fetch(`${AUTH}/logout?scope=local`, { method: "POST", headers: authHeaders({ Authorization: `Bearer ${accessToken}` }) });
  } catch (_) { /* best effort */ }
}

function istDayStartIso(): string {
  const ist = new Date(Date.now() + 5.5 * 3600 * 1000);
  ist.setUTCHours(0, 0, 0, 0);
  return new Date(ist.getTime() - 5.5 * 3600 * 1000).toISOString();
}

serve(async (req) => {
  const ch = cors(req);
  const json = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { ...ch, "Content-Type": "application/json" } });
  if (req.method === "OPTIONS") return new Response("ok", { headers: ch });
  if (req.method !== "POST") return json(405, { error: "method not allowed" });
  if (!ENABLED) return json(200, { error: "Login by emailed code is turned off on this server." });

  let body: any = {};
  try { body = await req.json(); } catch { body = {}; }
  const email = String(body?.email || "").trim().toLowerCase();
  const password = String(body?.password || "");
  if (!email || !password || email.length > 320 || password.length > 1024) {
    return json(200, { error: "Enter your email and password." });
  }

  // 1. Check the password (internal call; the proxy blocks the public password login).
  const pr = await fetch(`${AUTH}/token?grant_type=password`, {
    method: "POST", headers: authHeaders(), body: JSON.stringify({ email, password }),
  });
  const pj: any = await pr.json().catch(() => ({}));
  if (!pr.ok || !pj?.access_token) {
    const msg = String(pj?.error_description || pj?.msg || pj?.message || "Invalid login credentials");
    return json(200, { error: msg });
  }

  const service = createClient(Deno.env.get("SUPABASE_URL")!, SERVICE, { auth: { persistSession: false } });

  // 2. Mail the one-time code (Auth calls the send-auth-email hook).
  const or = await fetch(`${AUTH}/otp`, {
    method: "POST", headers: authHeaders(), body: JSON.stringify({ email, create_user: false }),
  });
  if (or.ok) {
    await logout(service, pj.access_token);
    return json(200, { otp: true });
  }
  const oj: any = await or.json().catch(() => ({}));
  const oMsg = String(oj?.error_description || oj?.msg || oj?.message || `status ${or.status}`);

  // 3. Mail failed. Emergency login for admins only, max BYPASS_PER_DAY per IST day.
  if (or.status >= 500 && pj?.user?.id) {
    const { data: role } = await service.from("user_roles").select("role").eq("user_id", pj.user.id).eq("role", "admin").maybeSingle();
    if (role) {
      const { count, error: countErr } = await service.from("admin_audit_logs").select("id", { count: "exact", head: true })
        .eq("source", "login-bypass").eq("email_id", email).gte("created_at", istDayStartIso());
      if (!countErr && (count ?? 0) < BYPASS_PER_DAY) {
        const used = (count ?? 0) + 1;
        const { error: logErr } = await service.rpc("log_system_event", {
          p_source: "login-bypass", p_status: "WARN", p_email: email,
          p_summary: `admin login without email code (${used}/${BYPASS_PER_DAY} today)`,
          p_detail: `code mail failed: ${oMsg}`,
        });
        // The daily limit counts these records, so no record means no emergency login.
        if (!logErr) {
          // The password check came from this function; the alert must show the person's own browser and address.
          const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim();
          await service.from("login_alerts").update({
            user_agent: (req.headers.get("user-agent") || "").slice(0, 500), ip: /^[0-9a-f.:]+$/i.test(ip) ? ip : null,
          }).eq("session_id", sessionId(pj.access_token));
          console.log(`[login-otp] admin login without code for ${maskEmail(email)} (${used}/${BYPASS_PER_DAY})`);
          return json(200, { session: { access_token: pj.access_token, refresh_token: pj.refresh_token }, bypass: true });
        }
      }
    }
  }
  await logout(service, pj.access_token);
  await service.rpc("log_system_event", {
    p_source: "login-otp", p_status: "ERROR", p_email: email, p_summary: "login code could not be sent", p_detail: oMsg,
  });
  console.error(`[login-otp] code send failed (${or.status}): ${oMsg}`);
  if (or.status === 429 || /seconds|rate/i.test(oMsg)) {
    return json(200, { error: "Please wait a minute before requesting another code." });
  }
  return json(200, { error: "Could not send the login code. Please try again later." });
});
