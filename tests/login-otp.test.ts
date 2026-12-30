// login-otp: the password is checked first, the session is never returned while the code can be mailed,
// and the emergency admin login is limited.
import { beforeEach, expect, it, vi } from "vitest";

let handler: (r: Request) => Promise<Response>;
let isAdmin = false;
let bypassesToday = 0;
let logFails = false;
vi.mock("https://deno.land/std@0.168.0/http/server.ts", () => ({ serve: (h: typeof handler) => { handler = h; } }));
vi.mock("https://esm.sh/@supabase/supabase-js@2", () => ({
  createClient: () => ({
    from: (table: string) => {
      const q: Record<string, unknown> = {};
      for (const m of ["select", "eq"]) q[m] = () => q;
      for (const m of ["delete", "update"]) q[m] = (v?: unknown) => ({ eq: async (_: string, id: string) => { alerts.push([m, id, v]); } });
      q.maybeSingle = async () => ({ data: table === "user_roles" && isAdmin ? { role: "admin" } : null });
      q.gte = async () => ({ count: bypassesToday, error: null });
      return q;
    },
    rpc: async () => ({ error: logFails ? { message: "x" } : null }),
  }),
}));

const calls: string[] = [];
const alerts: unknown[][] = [];
const TOKEN = `h.${btoa(JSON.stringify({ session_id: "sess1" }))}.s`;
async function login(opts: { enabled?: string; passwordOk?: boolean; otpStatus?: number } = {}) {
  const { enabled = "true", passwordOk = true, otpStatus = 200 } = opts;
  calls.length = 0;
  alerts.length = 0;
  const env: Record<string, string> = { LOGIN_EMAIL_CODE: enabled, SITE_URL: "https://app.test", SUPABASE_URL: "http://kong:8000" };
  vi.stubGlobal("Deno", { env: { get: (k: string) => env[k] } });
  vi.stubGlobal("fetch", async (url: string) => {
    calls.push(url.replace("http://kong:8000/auth/v1", ""));
    if (url.includes("/token")) {
      return passwordOk
        ? Response.json({ access_token: TOKEN, refresh_token: "rt", user: { id: "u1" } })
        : Response.json({ msg: "Invalid login credentials" }, { status: 400 });
    }
    if (url.includes("/otp")) return Response.json(otpStatus === 200 ? {} : { msg: "hook failed" }, { status: otpStatus });
    return new Response(null, { status: 204 });
  });
  vi.resetModules();
  await import("../supabase/functions/login-otp/index.ts");
  const res = await handler(new Request("http://x/", { method: "POST", headers: { origin: "https://evil.test", "user-agent": "Browser/1", "x-forwarded-for": "49.36.1.2, 10.0.0.1" }, body: JSON.stringify({ email: "A@b.test", password: "pw" }) }));
  return { body: await res.json(), origin: res.headers.get("access-control-allow-origin") };
}

beforeEach(() => { isAdmin = false; bypassesToday = 0; logFails = false; });

it("mails a code, drops the password session and returns no token", async () => {
  const r = await login();
  expect(r.body).toEqual({ otp: true });
  expect(calls).toEqual(["/token?grant_type=password", "/otp", "/logout?scope=local"]);
  expect(alerts).toEqual([["delete", "sess1", undefined]]); // no sign-in alert for the password check
  expect(r.origin).toBe("https://app.test");
});
it("sends no code for a wrong password", async () => {
  expect((await login({ passwordOk: false })).body).toEqual({ error: "Invalid login credentials" });
  expect(calls).toEqual(["/token?grant_type=password"]);
});
it("does nothing when the setting is off", async () => {
  expect((await login({ enabled: "false" })).body.error).toMatch(/turned off/);
  expect(calls).toEqual([]);
});
it("lets only an admin in while mail is down, twice a day, and only when it is recorded", async () => {
  expect((await login({ otpStatus: 500 })).body.session).toBeUndefined();
  isAdmin = true;
  expect((await login({ otpStatus: 500 })).body.session).toEqual({ access_token: TOKEN, refresh_token: "rt" });
  expect(alerts).toEqual([["update", "sess1", { user_agent: "Browser/1", ip: "49.36.1.2" }]]);
  expect((await login({ otpStatus: 429 })).body.session).toBeUndefined();
  bypassesToday = 2;
  expect((await login({ otpStatus: 500 })).body.session).toBeUndefined();
  bypassesToday = 0;
  logFails = true;
  expect((await login({ otpStatus: 500 })).body.session).toBeUndefined();
});
