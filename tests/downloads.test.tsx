// The warning about a failed NVD or CERT-In download: the box admins see and the mail they get.
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DownloadWarning } from "@/components/DownloadWarning";
import { downloadAlert, type DownloadProblem, sendDownloadAlerts } from "../supabase/functions/send-notifications/downloads.ts";

const state = vi.hoisted(() => ({ rows: [] as any[], admin: true, rpc: 0 }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: async () => { state.rpc++; return { data: state.rows, error: null }; } } }));
vi.mock("@/contexts/AdminContext", () => ({ useAdmin: () => ({ isAdminAuthenticated: state.admin }) }));

const failed = { source: "nvd", state: "failed", problem: "NVD answered <HTTP 503>", ok_at: "2027-01-01T19:00:00Z", finished_at: "2027-01-02T19:00:00Z" } as const;
const overdue = { source: "cert_in", state: "overdue", problem: null, ok_at: null, finished_at: null } as const;
const ok = { source: "cert_in", state: "ok", problem: null, ok_at: "2027-01-01T19:00:00Z", finished_at: "2027-01-01T19:00:00Z" } as const;

describe("warning in the app", () => {
  const show = () => render(<QueryClientProvider client={new QueryClient()}><MemoryRouter><DownloadWarning /></MemoryRouter></QueryClientProvider>);
  beforeEach(() => { state.admin = true; state.rpc = 0; });

  it("names the download, the reason and the last complete one", async () => {
    state.rows = [failed, ok];
    show();
    const box = await screen.findByRole("alert");
    expect(box).toHaveTextContent("CVE download (NVD): NVD answered <HTTP 503> Last complete: 2 Jan 2027, 00:30 IST.");
    expect(box).not.toHaveTextContent("CERT-In");
  });
  it("is hidden while all is well, and never asks for other users", async () => {
    state.rows = [ok];
    show();
    await waitFor(() => expect(state.rpc).toBe(1));
    expect(screen.queryByRole("alert")).toBeNull();
    state.admin = false;
    show();
    expect(state.rpc).toBe(1);
  });
});

describe("mail to admins", () => {
  const recipients = ["a@x.test", "b@x.test"];
  let env: Record<string, string>;
  let claims: DownloadProblem[];
  const updates: any[] = [];
  const service = {
    rpc: vi.fn(async () => ({ data: claims, error: null })),
    from: () => ({ update: (v: any) => ({ in: async (_: string, sources: string[]) => { updates.push([v, sources]); } }) }),
  };
  beforeEach(() => {
    env = { SMTP_FROM_EMAIL: "from@x.test", SMTP_HOST: "smtp.test", SITE_URL: "https://app.test/" };
    vi.stubGlobal("Deno", { env: { get: (k: string) => env[k] } });
    claims = [{ ...failed, recipients }]; updates.length = 0; service.rpc.mockClear();
  });

  it("says what failed, since when, and what to do", () => {
    const { subject, html } = downloadAlert([{ ...failed, recipients }], "https://app.test");
    expect(subject).toBe("Action needed: CVE download (NVD) incomplete");
    for (const t of ["NVD answered &lt;HTTP 503&gt;", "2 January 2027", "12:30 AM IST", "by Avotrix", "https://app.test/admin/panel?tab=health"]) expect(html).toContain(t);
    expect(downloadAlert([{ ...overdue, recipients }], "x").subject).toBe("Action needed: CERT-In download did not run");
  });
  it("goes to each admin separately", async () => {
    const send = vi.fn(async () => {});
    expect(await sendDownloadAlerts(service, send)).toBe(2);
    expect(send.mock.calls.map((c: any[]) => c[0])).toEqual(recipients);
    expect(updates).toEqual([]);
  });
  it("tries again in an hour when nobody could be reached", async () => {
    expect(await sendDownloadAlerts(service, async () => { throw new Error("smtp down"); })).toBe(0);
    expect(updates[0][1]).toEqual(["nvd"]);
    expect(Date.now() - Date.parse(updates[0][0].alerted_at)).toBeCloseTo((7 * 24 - 1) * 3_600_000, -4);
  });
  it("leaves the alert waiting while mail is off", async () => {
    env.SMTP_HOST = "supabase-mail";
    expect(await sendDownloadAlerts(service, async () => {})).toBe(0);
    expect(service.rpc).not.toHaveBeenCalled();
  });
});
