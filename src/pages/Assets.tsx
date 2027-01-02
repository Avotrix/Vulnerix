import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { Download, Loader2, Monitor, Plus, Search } from "lucide-react";
import DashboardLayout from "@/components/layout/DashboardLayout";
import AddAssetModal from "@/components/modals/AddAssetModal";
import WhatsNewDialog from "@/components/modals/WhatsNewDialog";
import { Badge } from "@/components/ui/badge";
import { SupportBadge } from "@/components/SupportBadge";
import { OsUpdateBadge } from "@/components/OsUpdateBadge";
import { useAssetOsSupport } from "@/hooks/useSupport";
import { useOsUpdates } from "@/hooks/useOsUpdates";
import { OS_UPDATE_LABEL } from "@/lib/osUpdates";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { Agent, AgentPlatform, agentPlatform, assetsApi, compareVersions, isAgentOnline, Tenant } from "@/lib/assetsApi";
import { planById, plansApi, TenantPlanUsage } from "@/lib/plans";
import { downloadFullReport } from "@/lib/reports";

const Assets = () => {
  const { toast } = useToast();
  const navigate = useNavigate();
  const [tenants, setTenants] = useState<Tenant[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [vulnCounts, setVulnCounts] = useState<Record<string, number>>({});
  // latest release per platform: Mac and Windows agents are versioned separately
  const [latestAgents, setLatestAgents] = useState<Record<AgentPlatform, string | null>>({ windows: null, macos: null, linux: null });
  const latestFor = (x: { os_name: string | null }) => latestAgents[agentPlatform(x.os_name)];
  const [whatsNewFor, setWhatsNewFor] = useState<Agent | null>(null);
  const [planUsage, setPlanUsage] = useState<TenantPlanUsage[]>([]);
  const [profileUsage, setProfileUsage] = useState<{ plan: "free" | "basic" | "advance"; name: string; tenant_name: string; tenant_name: string; asset_limit: number; assets_used: number } | null>(null);
  useEffect(() => { plansApi.usage().then(setPlanUsage).catch(() => setPlanUsage([])); plansApi.profile().then(setProfileUsage).catch(() => setProfileUsage(null)); }, [agents]);
  useEffect(() => {
    Promise.all([assetsApi.latestAgentVersion("windows"), assetsApi.latestAgentVersion("macos"), assetsApi.latestAgentVersion("linux")])
      .then(([windows, macos, linux]) => setLatestAgents({ windows, macos, linux }));
  }, []);
  const [loading, setLoading] = useState(true);
  const [client, setClient] = useState("all");
  const [search, setSearch] = useState("");
  const { data: osSupport = [] } = useAssetOsSupport();
  const osSupportOf = useMemo(() => new Map(osSupport.map((s) => [s.agent_id, s])), [osSupport]);
  const { data: osUpdates = [] } = useOsUpdates();
  const osUpdateOf = useMemo(() => new Map(osUpdates.map((u) => [u.agent_id, u])), [osUpdates]);
  const [params, setParams] = useSearchParams();
  const updates = params.get("updates") ?? "all";
  const setUpdates = (v: string) =>
    setParams((p) => { if (v === "all") p.delete("updates"); else p.set("updates", v); return p; }, { replace: true });
  const [addOpen, setAddOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const [t, a, c, vc] = await Promise.all([
        assetsApi.listTenants(),
        assetsApi.listAgents(),
        assetsApi.softwareCounts(),
        assetsApi.vulnCounts().catch(() => ({} as Record<string, number>)),
      ]);
      setTenants(t);
      setAgents(a);
      setCounts(c);
      setVulnCounts(vc);
    } catch (e) {
      toast({ title: "Could not load assets", description: (e as Error).message, variant: "destructive" });
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  const tenantName = useMemo(() => Object.fromEntries(tenants.map((t) => [t.id, t.name])), [tenants]);

  const rows = agents.filter((a) => {
    if (client !== "all" && a.tenant_id !== client) return false;
    if (updates !== "all" && osUpdateOf.get(a.id)?.status !== updates) return false;
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return [a.hostname, a.os_name, a.os_build, a.logged_on_user, a.ip_primary].some((v) => (v || "").toLowerCase().includes(q));
  });

  const [reportProgress, setReportProgress] = useState<string | null>(null);
  const downloadReport = async () => {
    setReportProgress(`0/${rows.length}`);
    try {
      const label = client === "all" ? "All clients" : tenantName[client] || client;
      await downloadFullReport(rows, tenantName, label, osUpdateOf, (d, t) => setReportProgress(`${d}/${t}`));
    } catch (e) {
      toast({ title: "Report failed", description: (e as Error).message, variant: "destructive" });
    } finally {
      setReportProgress(null);
    }
  };

  const planRows = profileUsage ? [profileUsage] : [];
  return (
    <DashboardLayout>
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-3xl font-display font-bold text-foreground">Assets</h1>
            <p className="text-muted-foreground">{rows.length} assets</p>
          </div>
          <div className="flex flex-wrap gap-3">
            <Button variant="outline" onClick={downloadReport} disabled={!!reportProgress || rows.length === 0} title="Excel workbook with the assets shown below, their software and vulnerabilities">
              {reportProgress ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Download className="h-4 w-4 mr-2" />}
              {reportProgress ? `Preparing ${reportProgress}` : "Download report"}
            </Button>
            <Button data-demo-lock variant="accent" onClick={() => setAddOpen(true)}>
              <Plus className="h-4 w-4 mr-2" />
              Add Asset
            </Button>
          </div>
        </div>

        {planRows.map((u) => {
          const full = u.assets_used >= u.asset_limit;
          const near = !full && u.assets_used >= Math.floor(u.asset_limit * 0.8);
          return (
            <div key="profile-plan" className={`rounded-lg border px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-sm ${full ? "border-destructive bg-destructive/5" : near ? "border-amber-500 bg-amber-50 dark:bg-amber-950/20" : "border-border bg-muted/30"}`}>
              <div>
                You are on the <span className="font-semibold">{planById(u.plan).name}</span> plan
                {" · "}{u.assets_used} / {u.asset_limit} assets used
                {full && <span className="text-destructive font-medium"> · limit reached, new PCs cannot be added</span>}
              </div>
              <Button size="sm" variant={full || near ? "accent" : "outline"} onClick={() => navigate("/pricing")}>
                {u.plan === "advance" ? "Need more assets?" : "View plans / Upgrade"}
              </Button>
            </div>
          );
        })}
        <div className="flex flex-col sm:flex-row gap-3">
          <Select value={client} onValueChange={setClient}>
            <SelectTrigger className="w-full sm:w-64">
              <SelectValue placeholder="All clients" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All clients</SelectItem>
              {tenants.map((t) => (
                <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={updates} onValueChange={setUpdates}>
            <SelectTrigger className="w-full sm:w-56" aria-label="System updates">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All system updates</SelectItem>
              {Object.entries(OS_UPDATE_LABEL).map(([status, label]) => (
                <SelectItem key={status} value={status}>{label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <div className="relative max-w-md flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input className="pl-9" placeholder="Search hostname, OS, user, IP" value={search} onChange={(e) => setSearch(e.target.value)} />
          </div>
        </div>

        {loading ? (
          <div className="flex items-center justify-center min-h-[300px]">
            <Loader2 className="h-8 w-8 animate-spin text-accent" />
          </div>
        ) : rows.length === 0 ? (
          <div className="text-center py-16 text-muted-foreground">
            <Monitor className="h-10 w-10 mx-auto mb-3" />
            {agents.length > 0 ? "No assets match the filters." : "No assets yet. Use Add Asset to enroll a PC."}
          </div>
        ) : (
          <div className="rounded-lg border border-border bg-background">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Hostname</TableHead>
                  <TableHead className="hidden md:table-cell">Client</TableHead>
                  <TableHead className="hidden md:table-cell">OS</TableHead>
                  <TableHead className="hidden md:table-cell">Software</TableHead>
                  <TableHead><span className="md:hidden">Vulns</span><span className="hidden md:inline">Vulnerabilities</span></TableHead>
                  <TableHead className="hidden md:table-cell">Agent version</TableHead>
                <TableHead className="hidden md:table-cell">Last seen</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((a) => {
                  const online = isAgentOnline(a);
                  return (
                    <TableRow key={a.id} className="cursor-pointer" onClick={() => navigate(`/assets/${a.id}`)}>
                      <TableCell className="font-medium">
                        <span className="[overflow-wrap:anywhere]">{a.hostname || a.id}</span>
                        {/* On phones, the main hidden columns */}
                        <div className="md:hidden mt-1 text-xs font-normal text-muted-foreground">
                          <div>{tenantName[a.tenant_id] || "—"}</div>
                          <div>{a.os_name || "—"}</div>
                          <div className="flex flex-wrap gap-x-2 gap-y-1">
                            <OsUpdateBadge update={osUpdateOf.get(a.id)} />
                            <SupportBadge support={osSupportOf.get(a.id)} problemsOnly plain />
                          </div>
                          <div>Seen {a.last_seen_at ? new Date(a.last_seen_at).toLocaleString() : "never"}</div>
                        </div>
                      </TableCell>
                      <TableCell className="hidden md:table-cell">{tenantName[a.tenant_id] || "—"}</TableCell>
                      <TableCell className="hidden md:table-cell">
                        <div>{[a.os_name, a.os_build].filter(Boolean).join(" build ") || "—"}</div>
                        <div className="flex flex-wrap gap-x-2 gap-y-1">
                          <OsUpdateBadge update={osUpdateOf.get(a.id)} />
                          <SupportBadge support={osSupportOf.get(a.id)} problemsOnly plain />
                        </div>
                      </TableCell>
                      <TableCell className="hidden md:table-cell">{counts[a.id] ?? 0}</TableCell>
                      <TableCell>{(vulnCounts[a.id] ?? 0) > 0 ? <Badge variant="destructive">{vulnCounts[a.id]}</Badge> : 0}</TableCell>
                      <TableCell className="hidden md:table-cell whitespace-nowrap">
                        {a.agent_version || "—"}
                        {a.update_status && ["pending", "downloading", "installing"].includes(a.update_status) ? (
                          <Badge variant="outline" className="ml-2">Updating to {a.update_target_version || latestFor(a)}</Badge>
                        ) : a.update_status === "failed" ? (
                          <Badge variant="destructive" className="ml-2" title={a.update_message || ""}>Update failed</Badge>
                        ) : latestFor(a) && a.agent_version && compareVersions(a.agent_version, latestFor(a)) < 0 ? (
                          <button type="button" title={`Latest is ${latestFor(a)}. Click for what's new`}
                            onClick={(e) => { e.stopPropagation(); setWhatsNewFor(a); }}>
                            <Badge variant="outline" className="ml-2 border-amber-500 text-amber-600 cursor-pointer hover:bg-amber-50">Update available</Badge>
                          </button>
                        ) : null}
                      </TableCell>
                      <TableCell className="hidden md:table-cell">{a.last_seen_at ? new Date(a.last_seen_at).toLocaleString() : "Never"}</TableCell>
                      <TableCell>
                        {a.status === "retired" ? (
                          <Badge variant="secondary">Retired</Badge>
                        ) : (
                          <Badge variant={online ? "default" : "outline"}>{online ? "Online" : "Offline"}</Badge>
                        )}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </div>
      <AddAssetModal
        isOpen={addOpen}
        onClose={() => {
          setAddOpen(false);
          load();
        }}
        tenants={tenants}
        defaultTenantId={client !== "all" ? client : undefined}
        onTenantsChanged={load}
      />
      <WhatsNewDialog open={!!whatsNewFor} onOpenChange={(o) => { if (!o) setWhatsNewFor(null); }}
        installed={whatsNewFor?.agent_version ?? null} hostname={whatsNewFor?.hostname ?? null}
        platform={agentPlatform(whatsNewFor?.os_name)} />
    </DashboardLayout>
  );
};

export default Assets;




