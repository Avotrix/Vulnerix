import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/contexts/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { PLANS, SUPPORT_EMAIL } from "@/lib/plans";

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

/** Upgrade / "need more assets" request. Saved in contact_messages and emailed to support. */
export default function PlanRequestDialog({ open, onOpenChange, plan, organization }: {
  open: boolean; onOpenChange: (o: boolean) => void; plan?: string; organization?: string;
}) {
  const { toast } = useToast();
  const { user } = useAuth();
  const [f, setF] = useState({ name: "", email: "", phone: "", organization: "", plan: "custom", assets: "", message: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) setF((p) => ({ ...p, email: user?.email || "", organization: organization ?? p.organization, plan: plan ?? p.plan }));
  }, [open, plan, organization, user?.email]);

  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const planLabel = f.plan === "custom" ? "More than 100 assets (custom)" : `${PLANS.find((p) => p.id === f.plan)?.name ?? f.plan} plan`;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const er: Record<string, string> = {};
    if (!f.name.trim()) er.name = "Name is required";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) er.email = "Valid email is required";
    if (!/^[+\d][\d\s()-]{6,19}$/.test(f.phone.trim())) er.phone = "Valid phone number is required";
    if (!f.organization.trim()) er.organization = "Organization is required";
    const assets = f.assets.trim() ? Number(f.assets) : null;
    if (assets !== null && (!Number.isInteger(assets) || assets < 1 || assets > 1000000)) er.assets = "Enter a number of assets";
    setErrors(er);
    if (Object.keys(er).length) return;
    setBusy(true);
    const row = {
      name: f.name.trim().slice(0, 200), email: f.email.trim().slice(0, 200), phone: f.phone.trim().slice(0, 30),
      organization: f.organization.trim().slice(0, 200), plan_requested: f.plan, assets_needed: assets,
      subject: `Plan request: ${planLabel}`, message: (f.message.trim() || "-").slice(0, 4000), user_id: user?.id ?? null,
    };
    const { error } = await (supabase as any).rpc("submit_plan_request", { p_name: row.name, p_phone: row.phone, p_organization: row.organization, p_plan: row.plan_requested, p_assets: row.assets_needed, p_message: row.message });
    if (error) {
      setBusy(false);
      toast({ title: "Could not send request", description: error.message, variant: "destructive" });
      return;
    }
    const cell = (k: string, v: string) => `<tr><td style="padding:6px;font-weight:bold">${k}</td><td style="padding:6px">${esc(v)}</td></tr>`;
    supabase.functions.invoke("send-email", {
      body: {
        kind: "contact", website: "",
        subject: `[Vulnerix] Plan request: ${planLabel} - ${row.organization}`,
        html: `<div style="font-family:sans-serif;max-width:600px"><h2>New plan request</h2><table>${
          cell("Name", row.name) + cell("Email", row.email) + cell("Phone", row.phone) + cell("Organization", row.organization) +
          cell("Plan", planLabel) + cell("Assets needed", assets ? String(assets) : "-") + cell("Signed-in user", user?.email ?? "-")
        }</table><h3>Message</h3><p style="white-space:pre-wrap">${esc(row.message)}</p></div>`,
      },
    }).catch(() => { /* request is saved even if the email fails */ });
    setBusy(false);
    toast({ title: "Request sent", description: `Thanks! Our team will contact you at ${row.email}.` });
    setF((p) => ({ ...p, message: "", assets: "" }));
    onOpenChange(false);
  };

  const field = (k: keyof typeof f, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div className="space-y-1">
      <Label htmlFor={`pr-${k}`}>{label}</Label>
      <Input id={`pr-${k}`} value={f[k]} onChange={set(k)} {...props} />
      {errors[k] && <p className="text-xs text-destructive">{errors[k]}</p>}
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Contact us about a plan</DialogTitle>
          <DialogDescription>Tell us what you need and we will get back to you. You can also write to {SUPPORT_EMAIL}.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {field("name", "Name *", { autoComplete: "name" })}
            {field("email", "Email *", { type: "email", readOnly: true, className: "bg-muted cursor-not-allowed" })}
            {field("phone", "Phone number *", { type: "tel", autoComplete: "tel" })}
            {field("organization", "Organization name *", { autoComplete: "organization" })}
            <div className="space-y-1">
              <Label htmlFor="pr-plan">Plan</Label>
              <select id="pr-plan" className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={f.plan} onChange={set("plan")}>
                {PLANS.filter((p) => p.id !== "free").map((p) => <option key={p.id} value={p.id}>{p.name} ({p.price} {p.priceNote}, up to {p.assetLimit} assets)</option>)}
                <option value="custom">More than 100 assets (custom)</option>
              </select>
            </div>
            {field("assets", "Number of assets", { type: "number", min: 1, placeholder: "e.g. 150" })}
          </div>
          <div className="space-y-1">
            <Label htmlFor="pr-message">Message</Label>
            <Textarea id="pr-message" rows={3} value={f.message} onChange={set("message")} placeholder="Anything we should know" />
          </div>
          <Button type="submit" className="w-full" disabled={busy}>{busy && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}Send request</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}


