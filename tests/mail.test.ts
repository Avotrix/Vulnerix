// Every mail carries the Vulnerix and Avotrix names and the logo, and the sign-in alert says who, when, where and with what.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { describeDevice, describePlace, istTime } from "../supabase/functions/login-alert/device.ts";

const sentMails: any[] = [];
let handler: (r: Request) => Promise<Response>;
let env: Record<string, string>;
let claims: any[];
let failSend = false;
const rpc = vi.fn();
const updated: string[] = [];
vi.mock("npm:nodemailer", () => ({
  default: { createTransport: () => ({ sendMail: async (m: any) => { if (failSend) throw new Error("smtp down"); sentMails.push(m); } }) },
}));
vi.mock("https://deno.land/std@0.168.0/http/server.ts", () => ({ serve: (h: typeof handler) => { handler = h; } }));
vi.mock("https://esm.sh/@supabase/supabase-js@2", () => ({
  createClient: () => ({
    auth: { getUser: async (t: string) => ({ data: { user: t === "user-token" ? { id: "u1", email: "a@b.test" } : null } }) },
    rpc: async (name: string, args: any) => { rpc(name, args); return { data: name === "claim_login_alerts" ? claims : null, error: null }; },
    from: () => ({ update: () => ({ eq: async (_: string, id: string) => { updated.push(id); return {}; } }) }),
  }),
}));

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";
const signIn = { session_id: "s1", email: "a@b.test", ip: "49.36.1.2", user_agent: UA, signed_in_at: "2026-12-29T11:34:00Z", attempts: 1, country: "IN", region: "Maharashtra", city: "Mumbai" };

beforeEach(() => {
  sentMails.length = 0; updated.length = 0; rpc.mockClear(); failSend = false; claims = [signIn];
  env = { SUPABASE_URL: "http://kong:8000", SUPABASE_SERVICE_ROLE_KEY: "service", SMTP_HOST: "smtp.test", SMTP_USER: "u", SMTP_PASS: "p", SMTP_FROM_EMAIL: "from@x.test", SITE_URL: "https://app.test" };
  vi.stubGlobal("Deno", { env: { get: (k: string) => env[k] } });
  vi.resetModules();
});

const FNS = ["login-alert", "send-auth-email", "send-email", "send-notifications"];
it("has the same mail.ts in every function that sends mail", () => {
  const read = (f: string) => readFileSync(`supabase/functions/${f}/mail.ts`, "utf8");
  for (const f of FNS) expect(read(f)).toBe(read(FNS[0]));
});

async function call(token: string) {
  await import("../supabase/functions/login-alert/index.ts");
  const r = await handler(new Request("http://x/", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: "{}" }));
  return { status: r.status, body: await r.json() };
}

describe("login-alert", () => {
  it("mails the account owner the time, device, place and address", async () => {
    expect(await call("user-token")).toEqual({ status: 200, body: { sent: 1 } });
    expect(rpc).toHaveBeenCalledWith("claim_login_alerts", { p_user: "u1" });
    const m = sentMails[0];
    expect(m.to).toBe("a@b.test");
    expect(m.from).toEqual({ name: "Vulnerix by Avotrix", address: "from@x.test" });
    for (const t of ["Tuesday, 29 December 2026, 5:04 PM IST", "Windows computer", "Chrome 143", "Mumbai, Maharashtra, India (approximate)", "49.36.1.2", "by Avotrix", "db-ip.com", "cid:vulnerix-logo"]) expect(m.html).toContain(t);
    expect(m.attachments[0].cid).toBe("vulnerix-logo");
    expect(updated).toEqual(["s1"]);
  });
  it("lets the scheduler send for everyone, and strangers for nobody", async () => {
    await call("service");
    expect(rpc).toHaveBeenCalledWith("claim_login_alerts", { p_user: null });
    rpc.mockClear();
    expect((await call("wrong")).status).toBe(401);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("keeps a failed alert for the next try", async () => {
    failSend = true;
    expect((await call("user-token")).body).toEqual({ sent: 0 });
    expect(updated).toEqual([]);
    expect(rpc).toHaveBeenCalledWith("log_system_event", expect.objectContaining({ p_source: "login-alert" }));
  });
  it("sends nothing when turned off or while mail is off", async () => {
    env.LOGIN_ALERTS = "false";
    expect((await call("user-token")).body.skipped).toBe("turned off");
    delete env.LOGIN_ALERTS; env.SMTP_HOST = "supabase-mail";
    expect((await call("user-token")).body.skipped).toBe("mail is off");
    expect(sentMails).toEqual([]);
  });
  it("escapes what the browser sends", async () => {
    claims = [{ ...signIn, user_agent: "<img src=x>" }];
    await call("user-token");
    expect(sentMails[0].html).not.toContain("<img src=x>");
  });
});

it("names devices and browsers", () => {
  const d = (ua: string) => { const r = describeDevice(ua); return `${r.device} / ${r.browser}`; };
  expect(d("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1")).toBe("iPhone / Safari 18");
  expect(d("Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36")).toBe("Android phone / Chrome 143");
  expect(d("Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36")).toBe("Android phone (SM-S921B) / Samsung Internet 27");
  expect(d(`${UA} Edg/143.0.0.0`)).toBe("Windows computer / Microsoft Edge 143");
  expect(d("Mozilla/5.0 (Android 15; Mobile; rv:145.0) Gecko/145.0 Firefox/145.0")).toBe("Android phone / Firefox 145");
  expect(d("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15")).toBe("Mac / Safari 18");
  expect(d("python-requests/2.34")).toBe("Unknown / Not a known browser (python-requests/2.34)");
  expect(d("")).toBe("Unknown / Unknown");
});
it("names places without inventing one", () => {
  expect(describePlace("192.168.1.5", null, null, null).place).toBe("Local network");
  expect(describePlace("49.36.1.2", null, null, null)).toEqual({ place: "Not available", fromDbIp: false });
  expect(describePlace("1.1.1.1", "SG", "Singapore", "Singapore").place).toBe("Singapore (approximate)");
  expect(istTime("2026-12-31T18:30:00Z")).toContain("1 January 2027, 12:00 AM IST");
});

async function sign(secret: string, id: string, ts: string, raw: string) {
  const key = await crypto.subtle.importKey("raw", Buffer.from(secret, "base64"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return "v1," + Buffer.from(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${id}.${ts}.${raw}`))).toString("base64");
}
it("brands every account mail and keeps the code or link in it", async () => {
  const secret = Buffer.from("secret-secret-secret").toString("base64");
  Object.assign(env, { SEND_EMAIL_HOOK_SECRET: `v1,whsec_${secret}`, API_EXTERNAL_URL: "https://app.test/supabase-api/auth/v1", LOGIN_EMAIL_CODE: "true" });
  await import("../supabase/functions/send-auth-email/index.ts");
  for (const type of ["recovery", "signup", "invite", "magiclink", "reauthentication"]) {
    const raw = JSON.stringify({ user: { email: "a@b.test" }, email_data: { email_action_type: type, token: "123456", token_hash: "hash", redirect_to: "https://app.test/r" } });
    const ts = String(Math.floor(Date.now() / 1000));
    const r = await handler(new Request("http://x/", { method: "POST", body: raw, headers: { "webhook-id": "1", "webhook-timestamp": ts, "webhook-signature": await sign(secret, "1", ts, raw) } }));
    expect(r.status).toBe(200);
    const m = sentMails.pop();
    expect(m.subject).toContain("Vulnerix");
    expect(m.html).toContain("by Avotrix");
    if (["recovery", "invite"].includes(type)) expect(m.html).toContain("https://app.test/supabase-api/auth/v1/verify?token=hash&amp;type=" + type);
    else expect(m.html).toContain("123456");
  }
});
