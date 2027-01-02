// Advisories page: the order of the list.
import { expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import Advisories from "@/pages/Advisories";

const day = (n: number) => new Date(Date.UTC(2026, 0, 1) - n * 86400000).toISOString();
const row = (id: string, severity_cve: string, age: number) => ({
  id, cve_match: `CVE-${id}`, severity_cve, source: "nvd", vendor: "PHP", product_name: "php", version: "8", email_id: "a@b.test",
  description: id.startsWith("fill") ? "other" : "main", cvss_score: 5, last_modified: day(age),
});
// Newest first, as the database returns them. The older critical one is beyond the first 1000 rows.
const rows = [
  row("info", "INFO", 0), row("low", "LOW", 1), row("medium", "MEDIUM", 2), row("high-new", "HIGH", 3), row("high-old", "high", 4),
  row("critical-new", "CRITICAL", 5), ...Array.from({ length: 1000 }, (_, i) => row(`fill-${i}`, "LOW", 6 + i)), row("critical-old", "CRITICAL", 2000),
];

vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { email: "a@b.test" } }) }));
vi.mock("@/hooks/useFixFirst", () => ({ useThreatIntel: () => new Map() }));
vi.mock("@/components/layout/DashboardLayout", () => ({ default: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => {
      let found: unknown[] = table === "tech_stack_results" ? rows : [];
      const q = {
        select: () => q, eq: () => q, order: () => q,
        range: (from: number, to: number) => { found = found.slice(from, to + 1); return q; },
        then: (ok: (r: unknown) => unknown) => Promise.resolve({ data: found.slice(0, 1000), error: null }).then(ok),
      };
      return q;
    },
    channel: () => { const c = { on: () => c, subscribe: () => c }; return c; },
    removeChannel: () => undefined,
  },
}));

it("lists critical, high, medium, low and then info, newest first within each", async () => {
  render(<MemoryRouter><Advisories /></MemoryRouter>);
  await screen.findByText("1007 vulnerabilities found");
  const shown = () => screen.getAllByText(/^CVE-/).map((e) => e.textContent);
  const first = ["CVE-critical-new", "CVE-critical-old", "CVE-high-new", "CVE-high-old", "CVE-medium"];
  expect(shown()).toEqual(first);
  fireEvent.change(screen.getByPlaceholderText(/Search by CVE/), { target: { value: "main" } });
  expect(shown()).toEqual(first);
  fireEvent.click(screen.getByText("Next"));
  expect(shown()).toEqual(["CVE-low", "CVE-info"]);
});
