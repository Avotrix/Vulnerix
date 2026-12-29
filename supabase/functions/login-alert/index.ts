// login-alert: emails the account owner after every sign-in: device, browser, place, IP address, date and time.
// The database records each sign-in (trigger on auth.sessions, migration 20261231000000); this function only
// sends what is recorded, so a caller cannot change what the mail says or who gets it. Two callers:
//   - the web app, right after a sign-in: sends the caller's own alerts
//   - the scheduler, every 5 minutes with the service role key: sends all that are left
// Turn it off with LOGIN_ALERTS=false in the Supabase .env.
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { brand, button, deliver, details, esc, hasGraph, p } from "./mail.ts";
import { describeDevice, describePlace, istTime } from "./device.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

interface SignIn {
  session_id: string; email: string; ip: string | null; user_agent: string | null; signed_in_at: string; attempts: number;
  country: string | null; region: string | null; city: string | null;
}

export function alertHtml(a: SignIn, siteUrl: string): string {
  const { device, browser } = describeDevice(a.user_agent);
  const { place, fromDbIp } = describePlace(a.ip, a.country, a.region, a.city);
  return brand("New sign-in to your account", p("Your Vulnerix account was just used to sign in.") + details([
    ["Account", esc(a.email)],
    ["Date and time", esc(istTime(a.signed_in_at))],
    ["Device", esc(device)],
    ["Browser", esc(browser)],
    ["Location", esc(place)],
    ["IP address", esc(a.ip || "Not available")],
  ]) + p("<strong>Was this you?</strong> Then there is nothing to do.") +
    p("<strong>Not you?</strong> Reset your password now with \"Forgot password?\" on the sign-in page, and tell your Vulnerix administrator.") +
    button(siteUrl, "Open Vulnerix"),
    { footer: fromDbIp ? `Location is estimated from the IP address. <a href="https://db-ip.com" style="color:#64748b;">IP Geolocation by DB-IP</a>` : undefined });
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") return json(405, { error: "method not allowed" });
  const url = Deno.env.get("SUPABASE_URL")!;
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
  const service = createClient(url, serviceKey, { auth: { persistSession: false } });

  const bearer = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  let userId: string | null = null;
  if (!bearer || bearer !== serviceKey) {
    const { data } = await service.auth.getUser(bearer);
    if (!data?.user) return json(401, { error: "login required" });
    userId = data.user.id;
  }

  if ((Deno.env.get("LOGIN_ALERTS") || "").trim().toLowerCase() === "false") return json(200, { sent: 0, skipped: "turned off" });
  // "supabase-mail" is the placeholder that configure_mail.py leaves while mail is off.
  const from = Deno.env.get("SMTP_FROM_EMAIL") || "";
  if (!from || (!hasGraph() && (Deno.env.get("SMTP_HOST") || "supabase-mail") === "supabase-mail")) return json(200, { sent: 0, skipped: "mail is off" });

  const { data, error } = await service.rpc("claim_login_alerts", { p_user: userId });
  if (error) {
    console.error("[login-alert] could not read the sign-ins:", error.message);
    return json(500, { error: "could not read the sign-ins" });
  }
  const siteUrl = (Deno.env.get("SITE_URL") || "http://localhost:8080").replace(/\/+$/, "");
  let sent = 0;
  for (const a of (data || []) as SignIn[]) {
    try {
      await deliver(from, [a.email], "New sign-in to your Vulnerix account", alertHtml(a, siteUrl), false);
      sent++;
      await service.from("login_alerts").update({ sent_at: new Date().toISOString() }).eq("session_id", a.session_id);
    } catch (e) {
      const detail = String((e as Error)?.message || e);
      console.error("[login-alert] send failed:", detail);
      if (a.attempts === 1) {
        await service.rpc("log_system_event", {
          p_source: "login-alert", p_status: "ERROR", p_email: a.email, p_summary: "sign-in alert could not be sent, will try again", p_detail: detail.slice(0, 2000),
        });
      }
    }
  }
  return json(200, { sent });
});
