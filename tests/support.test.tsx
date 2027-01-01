// End-of-support labels: wording, and the section in the alert mails (sent once per product and state).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { SupportBadge } from "@/components/SupportBadge";
import { daysLeft, type Support, supportText } from "@/lib/support";

const mails: any[] = [];
const tables: Record<string, any[]> = {};
let supportRows: any[] = [];
let supportError: { message: string } | null = null;
let handler: (r: Request) => Promise<Response>;

vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));
vi.mock("npm:nodemailer", () => ({ default: { createTransport: () => ({ sendMail: async (m: any) => { mails.push(m); } }) } }));
vi.mock("npm:exceljs", () => ({ default: {} }));
vi.mock("https://deno.land/std@0.168.0/http/server.ts", () => ({ serve: (h: typeof handler) => { handler = h; } }));
vi.mock("https://esm.sh/@supabase/supabase-js@2", () => ({
  SupabaseClient: class {},
  createClient: () => {
    const query = (rows: any[]) => {
      let found = rows;
      const q: any = {
        select: () => q, limit: () => q, order: () => q,
        eq: (k: string, v: any) => { found = found.filter((r) => r[k] === v); return q; },
        neq: (k: string, v: any) => { found = found.filter((r) => r[k] !== v); return q; },
        gte: () => q,
        in: (k: string, v: any[]) => { found = found.filter((r) => v.includes(r[k])); return q; },
        like: (k: string, v: string) => { found = found.filter((r) => r[k].startsWith(v.replace("%", ""))); return q; },
        maybeSingle: async () => ({ data: found[0] ?? null, error: null }),
        then: (ok: any) => Promise.resolve({ data: supportError && rows === supportRows ? null : found, error: rows === supportRows ? supportError : null }).then(ok),
      };
      return q;
    };
    return {
      from: (t: string) => Object.assign(query((tables[t] ??= [])), {
        upsert: async (rows: any[]) => { tables[t].push(...rows.map((r) => ({ id: "x", ...r }))); return {}; },
        insert: async () => ({}),
      }),
      rpc: () => query(supportRows),
    };
  },
}));

const product = { org_name: "Acme", vendor: "PHP", product: "php", version: "8.2.5", status: "ended", ends_on: "2026-12-31", extended_until: null };
const stack = (org_name: string) => ({ vendor: "PHP", product_name: "php", version: "8.2.5", org_name, email_id: "a@b.test", email_list: `${org_name}@b.test` });
const cve = {
  id: "1", vendor: "PHP", product_name: "php", version: "8.2.5", org_name: "Acme", email_id: "a@b.test", cve_match: "CVE-2026-1", severity_cve: "High",
  cert_in: null, description: "d", cvss_score: 8, last_modified: new Date().toISOString(), created_at: new Date().toISOString(),
};

describe("alert mails", () => {
  beforeEach(async () => {
    mails.length = 0;
    supportError = null;
    supportRows = [product];
    for (const k of Object.keys(tables)) delete tables[k];
    tables.user_settings = [{ email_id: "a@b.test", email_enabled: true, cron_schedule_type: "immediate", reassurance_enabled: false }];
    tables.tech_stack = [stack("Acme")];
    const env: Record<string, string> = { SUPABASE_URL: "http://x", SUPABASE_ANON_KEY: "a", SUPABASE_SERVICE_ROLE_KEY: "service", SMTP_HOST: "h", SMTP_USER: "u", SMTP_PASS: "p", SITE_URL: "https://app.test" };
    vi.stubGlobal("Deno", { env: { get: (k: string) => env[k] } });
    vi.spyOn(console, "log").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.resetModules();
    await import("../supabase/functions/send-notifications/index.ts");
  });
  const run = async () => {
    const body = JSON.stringify({ trigger: "immediate_post_refresh", targetEmail: "a@b.test" });
    expect((await handler(new Request("http://x/", { method: "POST", headers: { Authorization: "Bearer service" }, body }))).status).toBe(200);
  };

  it("adds the section to the vulnerability alert, once", async () => {
    tables.tech_stack_results = [cve];
    await run();
    expect(mails).toHaveLength(1);
    expect(mails[0].subject).toContain("1 new advisory");
    expect(mails[0].html).toContain("No longer supported");
    expect(mails[0].html).toContain("Ended 31 Dec 2026");
    await run();
    expect(mails).toHaveLength(1);
    tables.tech_stack_results.push({ ...cve, cve_match: "CVE-2026-2" });
    await run();
    expect(mails).toHaveLength(2);
    expect(mails[1].html).not.toContain("No longer supported");
  });

  it("is sent on its own when there is no new vulnerability, and again when support has ended", async () => {
    supportRows = [{ ...product, status: "soon" }];
    await run();
    await run();
    expect(mails.map((m) => m.subject)).toEqual(["Vulnerix: support has ended or ends soon for 1 product(s)"]);
    supportRows = [product];
    await run();
    expect(mails).toHaveLength(2);
  });

  it("mails each organization only about its own products", async () => {
    tables.tech_stack.push(stack("Other"));
    supportRows = [product, { ...product, org_name: "Other", product: "other-product" }];
    await run();
    expect(mails).toHaveLength(2);
    const other = mails.find((m) => String(m.to).includes("Other@"));
    expect(other.html).toContain("other-product");
    expect(other.html).not.toContain(">php<");
    expect(String(other.to)).not.toContain("Acme@");
  });

  it("still sends the vulnerability alert when support dates cannot be read", async () => {
    tables.tech_stack_results = [cve];
    supportError = { message: "function does not exist" };
    await run();
    expect(mails).toHaveLength(1);
    expect(mails[0].html).not.toContain("No longer supported");
  });
});

describe("labels", () => {
  const s: Support = { status: "ended", label: "PHP", cycle: "8.2", ends_on: "2026-12-31", extended_until: null, link: null };
  const now = new Date("2027-01-02T20:00:00Z");

  it("says when support ends", () => {
    expect(supportText(s, now)).toBe("Support ended 31 Dec 2026");
    expect(supportText({ ...s, ends_on: null }, now)).toBe("Support ended");
    expect(supportText({ ...s, status: "soon", ends_on: "2027-03-03" }, now)).toBe("Support ends in 60 days");
    expect(supportText({ ...s, status: "soon", ends_on: "2027-01-03" }, now)).toBe("Support ends in 1 day");
    expect(supportText({ ...s, status: "soon", ends_on: "2027-01-02" }, now)).toBe("Support ends today");
    expect(supportText({ ...s, status: "supported", ends_on: null }, now)).toBe("Supported");
    expect(daysLeft("2027-01-02", now)).toBe(0);
  });

  it("does not pass off missing data as supported", () => {
    const { container, rerender } = render(<SupportBadge support={null} />);
    expect(screen.getByText("Support date unknown")).toBeInTheDocument();
    rerender(<SupportBadge support={undefined} />);
    expect(container.textContent).toBe("");
    rerender(<SupportBadge support={{ ...s, extended_until: "2029-01-01" }} />);
    expect(container.textContent).toContain("Extended support until 1 Jan 2029");
  });
});
