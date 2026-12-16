import { supabase } from "@/integrations/supabase/client";

// Vulnerix plans. Asset limits are enforced by the server when a new PC enrolls (plan_asset_limit).
export type PlanId = "free" | "basic" | "advance";

export interface Plan {
  id: PlanId;
  name: string;
  price: string;
  priceNote: string;
  tagline: string;
  assetLimit: number;
  report: string;
  support: string;
  includesFrom?: string;
  features: string[];
}

export const PLANS: Plan[] = [
  {
    id: "free", name: "Free", price: "$0", priceNote: "forever", tagline: "Get started with essential visibility",
    assetLimit: 10, report: "Monthly vulnerability report", support: "Community / documentation only",
    features: ["Up to 10 assets", "Asset inventory (software, hardware, network)", "NVD and CERT-In vulnerability matching", "Monthly vulnerability report"],
  },
  {
    id: "basic", name: "Basic", price: "$1", priceNote: "per agent per month", tagline: "For growing teams",
    assetLimit: 50, report: "Weekly vulnerability report", support: "Email support, reply within 24 business hours",
    includesFrom: "Free",
    features: ["Up to 50 assets", "Weekly vulnerability report", "Email support within 24 business hours"],
  },
  {
    id: "advance", name: "Advance", price: "$2", priceNote: "per agent per month", tagline: "Full coverage with faster support",
    assetLimit: 100, report: "Daily vulnerability report", support: "Priority support, reply within 12 business hours",
    includesFrom: "Basic",
    features: ["Up to 100 assets", "Daily vulnerability report", "Remote agent updates from the portal", "Priority support within 12 business hours"],
  },
];

export const planById = (id?: string | null): Plan => PLANS.find((p) => p.id === id) ?? PLANS[0];

/** What a plan allows. Defined once in the database (plan_entitlements) and checked by the server; the UI reads it. */
export interface Entitlements {
  plan: PlanId; name: string; asset_limit: number;
  report_frequency: "monthly" | "weekly" | "daily"; support_hours: number | null; remote_updates: boolean;
}
/** `name` is the plan name (Basic); `tenant_name` is the client (Avotrix). */
export interface TenantPlanUsage extends Entitlements { tenant_id: string; tenant_name: string; assets_used: number }
export interface ProfilePlanUsage { plan: PlanId; name: string; asset_limit: number; assets_used: number }
export interface MyEntitlements extends Entitlements { tenant_id: string | null; tenant_name: string | null }
/** PCs that can still be added; token max uses may not exceed this (min 1 so registered PCs can re-install). */
export const remainingAssets = (u: Pick<TenantPlanUsage, "asset_limit" | "assets_used">) => Math.max(u.asset_limit - u.assets_used, 0);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

export const plansApi = {
  async usage(): Promise<TenantPlanUsage[]> { const { data, error } = await db.rpc("tenant_plan_usage"); if (error) throw new Error(error.message); return data || []; },
  async profile(): Promise<ProfilePlanUsage> { const { data, error } = await db.rpc("profile_plan_usage"); if (error) throw new Error(error.message); return data; },
  async tenant(tenantId: string): Promise<TenantPlanUsage | null> {
    return (await this.usage()).find((u) => u.tenant_id === tenantId) ?? null;
  },
  /** Plan of the signed-in user's organization (Settings > organization); Free if none matches. */
  async mine(): Promise<MyEntitlements | null> {
    const { data, error } = await db.rpc("my_entitlements");
    return error ? null : data;
  },
  async setPlan(tenantId: string, plan: PlanId): Promise<void> {
    const { error } = await db.rpc("admin_set_tenant_plan", { p_tenant_id: tenantId, p_plan: plan });
    if (error) throw new Error(error.message);
  },
};

export const SUPPORT_EMAIL = "support@avotrix.com";

