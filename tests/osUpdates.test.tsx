// Missing Windows and macOS updates: wording of the labels, and the list on the PC's page.
import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { MissingOsUpdates } from "@/components/MissingOsUpdates";
import { OsUpdateBadge } from "@/components/OsUpdateBadge";
import { type OsUpdate, osUpdateDetail } from "@/lib/osUpdates";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("@/integrations/supabase/client", () => ({ supabase: { rpc: (...a: unknown[]) => ({ range: async () => ({ data: rpc(...a), error: null }) }) } }));

const update = (u: Partial<OsUpdate>): OsUpdate => ({
  agent_id: "a", status: "overdue", reason: null, installed: "26100.7171", latest: "26100.7623", since: "2026-01-13", cves: 25, exploited: 1, ...u,
});

describe("OS update labels", () => {
  it("explains each state", () => {
    expect(osUpdateDetail(update({}))).toBe("Installed 26100.7171, latest 26100.7623. Missing since 13 Jan 2026. Fixes 25 known CVEs, 1 used in real attacks.");
    expect(osUpdateDetail(update({ cves: 1, exploited: 0 }))).toContain("Fixes 1 known CVE.");
    expect(osUpdateDetail(update({ status: "up_to_date", since: null, cves: 0 }))).toContain("No newer security update is known");
    expect(osUpdateDetail(update({ status: "unknown", reason: "hotpatch" }))).toContain("hotpatching");
  });

  it("shows nothing for other systems", () => {
    const { container } = render(<OsUpdateBadge />);
    expect(container).toBeEmptyDOMElement();
  });

  it("lists the CVEs of the missing updates, 20 at first", async () => {
    rpc.mockReturnValue(Array.from({ length: 25 }, (_, i) => ({
      cve_id: `CVE-2026-${1000 + i}`, fixed_in: "26100.7623", released: "2026-01-13", severity: "HIGH", cvss_score: 7.8, description: "x", kev: i === 0, kev_ransomware: false,
    })));
    render(<QueryClientProvider client={new QueryClient()}><MissingOsUpdates update={update({})} /></QueryClientProvider>);
    expect(await screen.findByText("CVE-2026-1000")).toBeInTheDocument();
    expect(screen.getByText("Known exploited")).toBeInTheDocument();
    expect(screen.queryByText("CVE-2026-1024")).toBeNull();
    fireEvent.click(screen.getByText("Show all 25"));
    expect(screen.getByText("CVE-2026-1024")).toBeInTheDocument();
  });
});
