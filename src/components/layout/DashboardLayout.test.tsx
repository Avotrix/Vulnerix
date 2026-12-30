import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import DashboardLayout from "@/components/layout/DashboardLayout";

const admin = vi.hoisted(() => ({ canUseAssets: false }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: null, logout: vi.fn() }) }));
vi.mock("@/contexts/AdminContext", () => ({
  useAdmin: () => ({ isAdminAuthenticated: admin.canUseAssets, canUseAssets: admin.canUseAssets }),
}));
vi.mock("@/integrations/supabase/client", () => {
  const channel = { on: () => channel, subscribe: () => ({ unsubscribe: () => undefined }) };
  return { supabase: { channel: () => channel } };
});

const openMenu = () => {
  render(<MemoryRouter initialEntries={["/dashboard"]}><DashboardLayout>page</DashboardLayout></MemoryRouter>);
  fireEvent.click(screen.getByRole("button", { name: "Open menu" }));
  return within(screen.getByRole("dialog"));
};
const labels = (menu: ReturnType<typeof openMenu>) => menu.getAllByRole("link").map((a) => a.textContent);

describe("phone and tablet menu", () => {
  beforeEach(() => { admin.canUseAssets = false; });

  it("lists the main pages, without Assets and Clients for a normal account", () => {
    expect(labels(openMenu())).toEqual(["Dashboard", "Advisories", "Tech Stack", "Contact"]);
  });

  it("also lists Assets and Clients when the account may use them", () => {
    admin.canUseAssets = true;
    expect(labels(openMenu())).toEqual(["Dashboard", "Advisories", "Tech Stack", "Assets", "Clients", "Contact"]);
  });

  it("closes after a page is chosen", () => {
    fireEvent.click(openMenu().getByRole("link", { name: "Tech Stack" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
