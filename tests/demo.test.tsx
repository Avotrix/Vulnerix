import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ComponentType } from "react";
import { CVES, DEMO_EMAIL, PCS, PRODUCTS } from "@/demo/data";
import { createDemoClient } from "@/demo/client";
import { DEMO_BLOCKED_EVENT, startDemo } from "@/demo/mode";

const at = (path: string) => window.history.replaceState(null, "", path);

describe("when the demo is on", () => {
  afterEach(() => { sessionStorage.clear(); at("/"); });

  it("does nothing when the server owner has not turned it on", () => {
    at("/demo");
    expect(startDemo(false)).toBe(false);
    expect(window.location.pathname).toBe("/demo");
    expect(sessionStorage.length).toBe(0);
  });

  it("starts at /demo and stays on for the tab", () => {
    at("/demo");
    expect(startDemo(true)).toBe(true);
    expect(window.location.pathname).toBe("/dashboard");
    at("/assets");
    expect(startDemo(true)).toBe(true);
  });

  it("never starts by itself, and ends on the pages for real accounts", () => {
    at("/dashboard");
    expect(startDemo(true)).toBe(false);
    for (const page of ["/auth", "/admin/panel", "/reset-password"]) {
      at("/demo"); startDemo(true);
      at(page);
      expect(startDemo(true)).toBe(false);
      at("/dashboard");
      expect(startDemo(true)).toBe(false);
    }
  });
});

describe("demo client", () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const db = createDemoClient() as any;

  it("reads with filters, order, count and paging", async () => {
    const all = await db.from("tech_stack").select("*").eq("email_id", DEMO_EMAIL).order("vendor");
    expect(all.data.length).toBe(PRODUCTS.length);
    expect(all.data[0].vendor <= all.data[1].vendor).toBe(true);
    expect((await db.from("tech_stack").select("*", { count: "exact", head: true }).eq("email_id", DEMO_EMAIL))).toMatchObject({ data: null, count: PRODUCTS.length });
    expect((await db.from("tech_stack").select("*").range(0, 2)).data.length).toBe(3);
    expect((await db.from("user_roles").select("role").maybeSingle()).data).toBeNull();
  });

  it("refuses every write and shows the sign-up message", async () => {
    const shown = vi.fn();
    window.addEventListener(DEMO_BLOCKED_EVENT, shown);
    const writes = [
      () => db.from("tech_stack").insert({}), () => db.from("tech_stack").update({}).eq("id", "demo-ts-1"),
      () => db.from("tech_stack").upsert([]), () => db.from("tech_stack").delete().eq("id", "demo-ts-1"),
      () => db.rpc("create_enrollment_token", {}), () => db.rpc("retire_agent", {}), () => db.rpc("save_ai_key", {}),
      () => db.functions.invoke("send-email", {}), () => db.functions.invoke("cve-engine"), () => db.functions.invoke("delete-user"),
      () => db.auth.updateUser({}),
    ];
    for (const write of writes) expect((await write()).error.message).toMatch(/sign up/i);
    expect(shown).toHaveBeenCalledTimes(writes.length);
    expect((await db.from("tech_stack").select("*")).data.length).toBe(PRODUCTS.length);
    window.removeEventListener(DEMO_BLOCKED_EVENT, shown);
  });

  it("has details for every CVE it lists", () => {
    const used = [...PRODUCTS.flatMap((p) => p[3].map(([id]) => id)), ...PCS.flatMap((pc) => pc.software.flatMap((s) => s.cves ?? []))];
    expect(used.filter((id) => !CVES[id])).toEqual([]);
    expect(Object.keys(CVES).filter((id) => !used.includes(id))).toEqual([]);
  });
});

describe("demo app", () => {
  let App: ComponentType;
  const network = vi.fn(() => Promise.reject(new Error("network used")));
  const socket = vi.fn();
  const warn = vi.spyOn(console, "warn");

  beforeAll(async () => {
    vi.stubEnv("VITE_DEMO", "true");
    vi.stubGlobal("fetch", network);
    vi.stubGlobal("WebSocket", socket);
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    vi.spyOn(XMLHttpRequest.prototype, "send").mockImplementation(network as never);
    localStorage.setItem("sb-real-auth-token", "keep");
    at("/demo");
    vi.resetModules();
    App = (await import("@/App")).default;
  }, 60_000);
  afterEach(cleanup);
  afterAll(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

  const open = (path: string) => { at(path); render(<App />); };

  it.each([
    ["/dashboard", "Security Overview"],
    ["/fix-first", /SharePoint Server 2019/],
    ["/advisories", /vulnerabilities found/],
    ["/tech-stack", "FortiOS"],
    ["/assets", "DEMO-MFG-PC01"],
    ["/assets/demo-pc-1", /Vulnerabilities \(8\)/],
    ["/dashboard", "3 PCs with overdue system updates"],
    ["/assets?updates=overdue", "3 assets"],
    ["/assets/demo-pc-2", "Update overdue"],
    ["/assets/demo-pc-4", /Vulnerabilities \(9\)/],
    ["/clients", "Demo Clinic"],
    ["/pricing", "Plans for every team"],
    ["/contact", "Contact Us"],
    ["/profile", "Manage your personal information"],
    ["/settings", "Danger Zone"],
  ])("%s opens with sample data and no network request", async (path, text) => {
    warn.mockClear();
    open(path);
    expect((await screen.findAllByText(text, undefined, { timeout: 5000 })).length).toBeGreaterThan(0);
    expect(screen.getByText(/Live demo, view only/)).toBeInTheDocument();
    expect(screen.queryByText("Sign up to use this feature")).toBeNull();
    expect(network).not.toHaveBeenCalled();
    expect(socket).not.toHaveBeenCalled();
    const gaps = warn.mock.calls.map(String).filter((m) => m.includes("[demo]") && !m.includes("install-info"));
    expect(gaps).toEqual([]);
    expect(localStorage.getItem("sb-real-auth-token")).toBe("keep");
  }, 15_000);

  it("the Advisories page opens with all advisories, not only recent ones", async () => {
    open("/advisories");
    expect((await screen.findAllByText("All Time", undefined, { timeout: 5000 })).length).toBeGreaterThan(0);
  }, 15_000);

  it.each([
    ["/tech-stack", "Add Manually"],
    ["/tech-stack", "Upload File"],
    ["/assets", "Add Asset"],
    ["/assets/demo-pc-1", "Retire agent"],
    ["/clients", "Create"],
    ["/settings", "Delete Account"],
  ])("%s: %s asks the visitor to sign up", async (path, label) => {
    open(path);
    const button = (await screen.findAllByRole("button", { name: label }, { timeout: 5000 }))[0];
    // A disabled button lets the click through to what is around it, as in a browser.
    fireEvent.click(button.hasAttribute("disabled") ? button.parentElement! : button);
    await waitFor(() => expect(screen.getByText("Sign up to use this feature")).toBeInTheDocument());
    expect(screen.getAllByRole("dialog").length).toBe(1);
    expect(network).not.toHaveBeenCalled();
  }, 15_000);
});
