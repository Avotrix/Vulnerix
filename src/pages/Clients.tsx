import { useCallback, useEffect, useState } from "react";
import { Building2, Key, Loader2, Plus } from "lucide-react";
import DashboardLayout from "@/components/layout/DashboardLayout";
import { InstallPanel, TokenForm } from "@/components/modals/AgentInstallPanel";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { Agent, assetsApi, EnrollmentToken, isAgentOnline, Tenant } from "@/lib/assetsApi";
import { useNavigate } from "react-router-dom";
import { planById, plansApi, TenantPlanUsage } from "@/lib/plans";

const tokenState = (t: EnrollmentToken): string => {
  if (t.revoked_at) return "Revoked";
  if (t.expires_at && new Date(t.expires_at).getTime() < Date.now()) return "Expired";
  if (t.max_uses !== null && t.use_count >= t.max_uses) return "Used up";
  return "Active";
};

const Clients = () => {
  const { toast } = useToast();
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [loading, setLoading] = useState(true);
  const [newName, setNewName] = useState("");
  const [creating, setCreating] = useState(false);
  const [deploy, setDeploy] = useState<Tenant | null>(null);
  const [tokens, setTokens] = useState<EnrollmentToken[]>([]);
  const [newToken, setNewToken] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [usage, setUsage] = useState<Record<string, { hostname: string | null; at: string }[]>>({});
  const [plans, setPlans] = useState<Record<string, TenantPlanUsage>>({});
  const loadPlans = useCallback(async () => {
    try { setPlans(Object.fromEntries((await plansApi.usage()).map((u) => [u.tenant_id, u]))); } catch { setPlans({}); }
  }, []);
  useEffect(() => { loadPlans(); }, [loadPlans, tenants]);
  const navigate = useNavigate();

  const load = useCallback(async () => {
    try {
      const [t, a] = await Promise.all([assetsApi.listTenants(), assetsApi.listAgents()]);
      setTenants(t);
      setAgents(a);
    } catch (e) {
      toast({ title: "Could not load clients", description: (e as Error).message, variant: "destructive" });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  const loadTokens = useCallback(
    async (tenantId: string) => {
      try {
        const [list, used] = await Promise.all([assetsApi.listTokens(tenantId), assetsApi.tokenUsage(tenantId)]);
        setTokens(list);
        setUsage(used);
      } catch (e) {
        toast({ title: "Could not load tokens", description: (e as Error).message, variant: "destructive" });
      }
    },
    [toast],
  );

  const openDeploy = (t: Tenant) => {
    setDeploy(t);
    setNewToken(null);
    setShowForm(false);
    setTokens([]);
    loadTokens(t.id);
  };

  const createClient = async () => {
    const name = newName.trim();
    if (!name) return;
    setCreating(true);
    try {
      await assetsApi.createClient(name);
      setNewName("");
      await load();
    } catch (e) {
      toast({ title: "Could not create client", description: (e as Error).message, variant: "destructive" });
    } finally {
      setCreating(false);
    }
  };

  const revoke = async (id: string) => {
    try {
      await assetsApi.revokeToken(id);
      if (deploy) await loadTokens(deploy.id);
      toast({ title: "Token revoked" });
    } catch (e) {
      toast({ title: "Revoke failed", description: (e as Error).message, variant: "destructive" });
    }
  };

  const stats = (tenantId: string) => {
    const list = agents.filter((a) => a.tenant_id === tenantId && a.status === "active");
    return { total: list.length, online: list.filter(isAgentOnline).length };
  };

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div>
          <h1 className="text-3xl font-display font-bold text-foreground">Clients</h1>
          <p className="text-muted-foreground">{tenants.length} clients</p>
        </div>

        <div data-demo-lock className="flex gap-2 max-w-md">
          <Input placeholder="New client name" value={newName} onChange={(e) => setNewName(e.target.value)} />
          <Button variant="accent" onClick={createClient} disabled={creating || !newName.trim()}>
            <Plus className="h-4 w-4 mr-2" /> Create
          </Button>
        </div>

        {loading ? (
          <div className="flex items-center justify-center min-h-[300px]">
            <Loader2 className="h-8 w-8 animate-spin text-accent" />
          </div>
        ) : (
          <div className="rounded-lg border border-border bg-background">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Client</TableHead>
                  <TableHead className="hidden md:table-cell">Plan</TableHead>
                  <TableHead>Assets</TableHead>
                  <TableHead className="hidden md:table-cell">Online</TableHead>
                  <TableHead className="text-right"><span className="sr-only md:not-sr-only">Agent deployment</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {tenants.map((t) => {
                  const s = stats(t.id);
                  return (
                    <TableRow key={t.id}>
                      <TableCell className="font-medium">
                        <div className="flex items-center gap-2"><Building2 className="h-4 w-4 shrink-0 text-muted-foreground" />{t.name}</div>
                        <div className="md:hidden mt-1 text-xs font-normal text-muted-foreground">
                          {planById(plans[t.id]?.plan).name} plan · {s.online} online
                        </div>
                      </TableCell>
                      <TableCell className="hidden md:table-cell">
                        <div className="flex items-center gap-2">
                          <Badge variant="outline">{planById(plans[t.id]?.plan).name}</Badge>
                          {plans[t.id]?.plan !== "advance" && (
                            <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => navigate("/pricing")}>Upgrade</Button>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="whitespace-nowrap">{s.total}{plans[t.id] ? ` / ${plans[t.id].asset_limit}` : ""}</TableCell>
                      <TableCell className="hidden md:table-cell">{s.online}</TableCell>
                      <TableCell className="text-right">
                        <Button variant="outline" size="sm" onClick={() => openDeploy(t)} aria-label={`Agent deployment for ${t.name}`}>
                          <Key className="h-4 w-4 md:mr-2" /> <span className="md:hidden">Deploy</span><span className="hidden md:inline">Agent deployment</span>
                        </Button>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </div>

      <Dialog open={!!deploy} onOpenChange={(o) => !o && setDeploy(null)}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Agent deployment: {deploy?.name}</DialogTitle>
            <DialogDescription>
              A token lets the agent installer register a PC under this client. It is needed only once per PC at install time;
              installed agents keep working after the token expires or is revoked. Revoke a token if it was shared by mistake.
              The full token is shown only when it is created.
            </DialogDescription>
          </DialogHeader>

          {newToken && deploy ? (
            <div className="space-y-4">
              <InstallPanel token={newToken} clientName={deploy.name} />
              <Button variant="outline" onClick={() => { setNewToken(null); loadTokens(deploy.id); }}>Done</Button>
            </div>
          ) : (
            <div className="space-y-5">
              {showForm && deploy ? (
                <div className="rounded-lg border border-border p-4">
                  <TokenForm tenantId={deploy.id} onCreated={(t) => { setNewToken(t); setShowForm(false); }} />
                </div>
              ) : (
                <Button data-demo-lock variant="accent" onClick={() => setShowForm(true)}>
                  <Plus className="h-4 w-4 mr-2" /> Generate token
                </Button>
              )}
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Token</TableHead>
                    <TableHead>Label</TableHead>
                    <TableHead title="PCs enrolled with this token / max allowed">Uses</TableHead>
                    <TableHead>Used by</TableHead>
                    <TableHead>Created</TableHead>
                    <TableHead title="After this date the token cannot enroll new PCs">Expires</TableHead>
                    <TableHead>State</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {tokens.map((t) => {
                    const st = tokenState(t);
                    return (
                      <TableRow key={t.id}>
                        <TableCell className="font-mono text-xs">{t.token_prefix}…</TableCell>
                        <TableCell>{t.label || "—"}</TableCell>
                        <TableCell>{t.use_count}{t.max_uses !== null ? ` / ${t.max_uses}` : ""}</TableCell>
                        <TableCell className="text-xs">
                          {(usage[t.id] || []).length === 0 ? <span className="text-muted-foreground">Not used yet</span>
                            : [...new Set((usage[t.id] || []).map((u) => u.hostname || "?"))].join(", ")}
                        </TableCell>
                        <TableCell className="text-xs whitespace-nowrap">{new Date(t.created_at).toLocaleDateString()}</TableCell>
                        <TableCell>{t.expires_at ? new Date(t.expires_at).toLocaleDateString() : "Never"}</TableCell>
                        <TableCell><Badge variant={st === "Active" ? "default" : "outline"}>{st}</Badge></TableCell>
                        <TableCell className="text-right">
                          {st === "Active" && (
                            <Button data-demo-lock variant="outline" size="sm" onClick={() => revoke(t.id)}>Revoke</Button>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                  {tokens.length === 0 && (
                    <TableRow><TableCell colSpan={8} className="text-center text-muted-foreground">No tokens yet</TableCell></TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </DashboardLayout>
  );
};

export default Clients;
