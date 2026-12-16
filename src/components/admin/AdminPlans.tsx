import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Loader2, RefreshCw } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { PLANS, PlanId, planById, plansApi, TenantPlanUsage } from "@/lib/plans";
import PlanRequestDialog from "@/components/modals/PlanRequestDialog";

// Admin only: assign a plan to each client. Normal users only see their plan and an Upgrade link.
export default function AdminPlans() {
  const { toast } = useToast();
  const navigate = useNavigate();
  const [rows, setRows] = useState<TenantPlanUsage[]>([]);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState<{ row: TenantPlanUsage; plan: PlanId } | null>(null);
  const [busy, setBusy] = useState(false);
  const [request, setRequest] = useState<{plan: string; org?: string} | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try { setRows(await plansApi.usage()); }
    catch (e) { toast({ title: "Could not load plans", description: (e as Error).message, variant: "destructive" }); }
    setLoading(false);
  }, [toast]);
  useEffect(() => { load(); }, [load]);

  const confirm = async () => {
    if (!pending) return;
    setBusy(true);
    try {
      await plansApi.setPlan(pending.row.tenant_id, pending.plan);
      toast({ title: `${pending.row.tenant_name} is now on the ${planById(pending.plan).name} plan` });
      setPending(null);
      load();
    } catch (e) {
      toast({ title: "Could not change plan", description: (e as Error).message, variant: "destructive" });
    }
    setBusy(false);
  };

  const target = pending ? planById(pending.plan) : null;
  const overLimit = !!pending && !!target && pending.row.assets_used > target.assetLimit;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Plans</h1>
          <p className="text-sm text-muted-foreground">Assign a plan to each client. Limits and features apply immediately. Every change is written to the audit log.</p>
        </div>
        <Button variant="outline" onClick={load} disabled={loading}><RefreshCw className="h-4 w-4 mr-2" />Refresh</Button>
      </div>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Clients</CardTitle>
          <CardDescription>
            {PLANS.map((p) => `${p.name}: up to ${p.assetLimit} assets, ${p.price} ${p.priceNote}`).join(" · ")}
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {loading ? <div className="flex justify-center py-10"><Loader2 className="h-6 w-6 animate-spin" /></div> : (
            <Table>
              <TableHeader><TableRow>
                <TableHead>Client</TableHead><TableHead>Current plan</TableHead><TableHead>Assets</TableHead>
                <TableHead>Support</TableHead><TableHead>Remote updates</TableHead><TableHead>Change plan</TableHead>
              </TableRow></TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.tenant_id}>
                    <TableCell className="font-medium">{r.tenant_name}</TableCell>
                    <TableCell><Badge variant="outline">{r.name}</Badge></TableCell>
                    <TableCell>{r.assets_used} / {r.asset_limit}</TableCell>
                    <TableCell className="text-xs">{r.support_hours ? `${r.support_hours} business hours` : "None"}</TableCell>
                    <TableCell className="text-xs">{r.remote_updates ? "Yes" : "No"}</TableCell>
                    <TableCell>
                      <select className="h-8 rounded-md border border-input bg-background px-2 text-sm" aria-label={`Plan for ${r.tenant_name}`}
                        value="free" onChange={(e) => { if (e.target.value !== "free") navigate("/pricing"); }}>
                        {PLANS.map((p) => <option key={p.id} value={p.id}>{p.name} (up to {p.assetLimit})</option>)}
                      </select>
                    </TableCell>
                  </TableRow>
                ))}
                {rows.length === 0 && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">No clients</TableCell></TableRow>}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <AlertDialog open={!!pending} onOpenChange={(o) => { if (!o) setPending(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Change {pending?.row.tenant_name} from {pending?.row.name} to {target?.name}?</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm">
                <p>Asset limit becomes {target?.assetLimit}. Support: {target?.support}. Report: {target?.report}.</p>
                {overLimit && <p className="text-destructive">This client already has {pending?.row.assets_used} assets. They keep reporting, but no new PCs can be added until the count is below {target?.assetLimit}.</p>}
                {pending?.row.remote_updates && pending.plan !== "advance" && <p className="text-amber-600">Remote agent updates stop for this client.</p>}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
            <AlertDialogAction disabled={busy} onClick={(e) => { e.preventDefault(); confirm(); }}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Change plan"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <PlanRequestDialog open={!!request} onOpenChange={(o) => { if (!o) setRequest(null); }} plan={request?.plan} organization={request?.org} />
    </div>
  );
}


