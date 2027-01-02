// A link to an admin page, for example in a mail, opens that page on a fresh page load.
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import App from "@/App";

const auth = vi.hoisted(() => ({ session: null as any, changed: null as any }));
vi.mock("@/integrations/supabase/client", () => {
  const query = (table: string) => {
    const result = { data: table === "user_roles" ? { role: "admin" } : null, error: null, count: 0 };
    const q: any = new Proxy({}, {
      get: (_, name) => name === "then" ? (ok: any) => Promise.resolve(result).then(ok) : () => q,
    });
    return q;
  };
  return {
    supabase: {
      auth: {
        onAuthStateChange: (f: any) => { auth.changed = f; return { data: { subscription: { unsubscribe: () => {} } } }; },
        getSession: async () => ({ data: { session: auth.session }, error: null }),
        signInWithPassword: async () => {
          auth.session = session;
          auth.changed("SIGNED_IN", session);
          return { data: { session, user: session.user }, error: null };
        },
      },
      from: query,
      rpc: async (name: string) => ({ data: name === "download_health" ? [] : null, error: null }),
      functions: { invoke: async () => ({ data: null, error: null }) },
    },
  };
});
const session = { user: { id: "u1", email: "admin@x.test", user_metadata: {} }, access_token: "t" };

beforeEach(() => window.history.replaceState(null, "", "/admin/panel?tab=health"));

it("for a signed-in admin, without a detour through the login page", async () => {
  auth.session = session;
  const visits = [vi.spyOn(window.history, "pushState"), vi.spyOn(window.history, "replaceState")];
  render(<App />);
  expect(await screen.findByRole("heading", { name: "System Health" }, { timeout: 5000 })).toBeInTheDocument();
  expect(window.location.search).toBe("?tab=health");
  expect(visits.flatMap((v) => v.mock.calls).map((c) => c[2]).filter((url) => url === "/admin")).toEqual([]);
});

it("after signing in", async () => {
  auth.session = null;
  render(<App />);
  fireEvent.change(await screen.findByLabelText(/email/i), { target: { value: "admin@x.test" } });
  fireEvent.change(screen.getByLabelText(/password/i), { target: { value: "secret" } });
  fireEvent.submit(screen.getByLabelText(/password/i).closest("form")!);
  await waitFor(() => expect(window.location.pathname + window.location.search).toBe("/admin/panel?tab=health"), { timeout: 5000 });
});
