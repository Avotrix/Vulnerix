import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Check, X } from "lucide-react";
import DashboardLayout from "@/components/layout/DashboardLayout";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import PlanRequestDialog from "@/components/modals/PlanRequestDialog";
import { PLANS, PlanId, plansApi, SUPPORT_EMAIL, TenantPlanUsage } from "@/lib/plans";

export default function Pricing() {
  const navigate = useNavigate();
  const [usage, setUsage] = useState<TenantPlanUsage[]>([]);
  const [request, setRequest] = useState<{ plan: string; org?: string } | null>(null);
  useEffect(() => { plansApi.usage().then(setUsage).catch(() => setUsage([])); }, []);
  const current = new Set(usage.map((u) => u.plan));
  const orgFor = (plan: PlanId) => usage.find((u) => u.plan !== plan)?.tenant_name ?? usage[0]?.tenant_name;

  return (
    <DashboardLayout>
      <div className="space-y-8">
        <div className="relative text-center space-y-2">
          <Button variant="ghost" size="icon" className="absolute right-0 top-0" aria-label="Close" title="Close"
            onClick={() => (window.history.length > 1 ? navigate(-1) : navigate("/assets"))}>
            <X className="h-5 w-5" />
          </Button>
          <h1 className="text-3xl font-display font-bold">Plans for every team</h1>
          <p className="text-muted-foreground">Start free. Upgrade when you need more assets, more frequent reports and faster support.</p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 max-w-5xl mx-auto">
          {PLANS.map((p) => (
            <div key={p.id} className={`rounded-xl border bg-background p-6 flex flex-col ${p.id === "basic" ? "border-accent shadow-lg" : "border-border"}`}>
              <div className="flex items-center justify-between">
                <h2 className="text-xl font-semibold">{p.name}</h2>
                {p.id === "basic" && <Badge>Popular</Badge>}
                {current.has(p.id) && <Badge variant="outline">Current plan</Badge>}
              </div>
              <p className="text-sm text-muted-foreground mt-1">{p.tagline}</p>
              <p className="mt-4"><span className="text-4xl font-bold">{p.price}</span> <span className="text-sm text-muted-foreground">{p.priceNote}</span></p>
              <p className="mt-4 text-sm font-medium">{p.includesFrom ? `Everything in ${p.includesFrom}, plus:` : "Includes:"}</p>
              <ul className="mt-2 space-y-2 text-sm flex-1">
                {p.features.map((f) => <li key={f} className="flex gap-2"><Check className="h-4 w-4 text-accent mt-0.5 shrink-0" />{f}</li>)}
              </ul>
              <div className="mt-4 text-xs text-muted-foreground space-y-1">
                <p>Report: {p.report}</p>
                <p>Support: {p.support}</p>
              </div>
              {p.id === "free" ? (
                <Button variant="outline" className="mt-6" disabled>{current.has("free") ? "Your current plan" : "Free"}</Button>
              ) : (
                <Button variant={p.id === "basic" ? "accent" : "default"} className="mt-6" data-demo-lock onClick={() => setRequest({ plan: p.id, org: orgFor(p.id) })}>
                  Upgrade to {p.name}
                </Button>
              )}
            </div>
          ))}
        </div>

        <div className="max-w-5xl mx-auto rounded-xl border border-border bg-muted/40 p-6 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div>
            <h3 className="font-semibold">Need more than 100 assets?</h3>
            <p className="text-sm text-muted-foreground">Get a custom plan. Reach out to us at {SUPPORT_EMAIL}.</p>
          </div>
          <Button data-demo-lock onClick={() => setRequest({ plan: "custom", org: usage[0]?.tenant_name })}>Contact us</Button>
        </div>
      </div>
      <PlanRequestDialog open={!!request} onOpenChange={(o) => { if (!o) setRequest(null); }} plan={request?.plan} organization={request?.org} />
    </DashboardLayout>
  );
}
