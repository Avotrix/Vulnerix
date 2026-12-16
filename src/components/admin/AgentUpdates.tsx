import { useCallback, useEffect, useMemo, useState } from "react";
import { Loader2, RefreshCw, Search, Upload } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";
import { Agent, AgentPlatform, agentPlatform, canSelfUpdate, compareVersions, formatBytes, isAgentOnline, platformLabel, SELF_UPDATE_MIN } from "@/lib/assetsApi";
import { plansApi, TenantPlanUsage } from "@/lib/plans";

// Admin: push a chosen agent release to selected machines, or turn on auto-update for them.
// Agents pick the request up on their next heartbeat (5 min), verify the release signature and upgrade silently.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

interface Release { version: string; platform: AgentPlatform; size_bytes: number | null; notes: string | null; created_at: string; sha256: string }
type PendingAction =
  | { kind: "update"; version: string; platform: AgentPlatform }
  | { kind: "auto"; enabled: boolean }
  | { kind: "cancel" }
  | { kind: "schedule"; all: boolean };

const fmtInterval = (s?: number | null) => {
  if (!s) return "-";
  if (s % 86400 === 0) return `${s / 86400} d`;
  if (s % 3600 === 0) return `${s / 3600} h`;
  return `${Math.round(s / 60)} min`;
};

const ACTIVE = ["pending", "downloading", "installing"];

export default function AgentUpdates() {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [releases, setReleases] = useState<Release[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [tenants, setTenants] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [version, setVersion] = useState<string>("");
  const [platform, setPlatform] = useState<AgentPlatform>("windows");
  const pick = (r: Release) => { setVersion(r.version); setPlatform(r.platform); };
  const [q, setQ] = useState("");
  const [confirm, setConfirm] = useState<PendingAction | null>(null);
  const [busy, setBusy] = useState(false);
  const [tenantPlans, setTenantPlans] = useState<Record<string, TenantPlanUsage>>({});
  const [defaults, setDefaults] = useState<{ heartbeat_s: number | null; inventory_s: number | null }>({ heartbeat_s: null, inventory_s: null });
  const [hbMin, setHbMin] = useState("15");
  const [invValue, setInvValue] = useState("1");
  const [invUnit, setInvUnit] = useState<"minutes" | "hours" | "days">("hours");
  const hbSeconds = Math.round(Number(hbMin) * 60);
  const invSeconds = Math.round(Number(invValue) * (invUnit === "minutes" ? 60 : invUnit === "hours" ? 3600 : 86400));
  const scheduleError =
    !Number.isFinite(hbSeconds) || hbSeconds < 900 || hbSeconds > 86400 ? "Check-in must be 15 minutes (900 s) to 24 hours (86400 s)"
      : !Number.isFinite(invSeconds) || invSeconds < 3600 || invSeconds > 86400 ? "Inventory must be 1 hour (3600 s) to 24 hours (86400 s)"
      : invSeconds < hbSeconds ? "Inventory cannot be more frequent than check-in" : null;

  const load = useCallback(async () => {
    setLoading(true);
    const s = await db.rpc("admin_get_agent_schedule");
    if (!s.error && s.data) {
      setDefaults(s.data);
      if (s.data.heartbeat_s) setHbMin(String(s.data.heartbeat_s / 60));
      if (s.data.inventory_s) {
        const v = s.data.inventory_s as number;
        if (v % 3600 === 0) { setInvValue(String(v / 3600)); setInvUnit("hours"); }
        else { setInvValue(String(v / 60)); setInvUnit("minutes"); }
      }
    }
    const [r, a, t] = await Promise.all([
      db.rpc("admin_list_agent_releases"),
      db.from("agents").select("id,tenant_id,hostname,status,agent_version,os_name,last_seen_at,heartbeat_interval_s,inventory_interval_s,update_target_version,auto_update,update_status,update_message,update_status_at")
        .eq("status", "active").order("hostname"),
      db.from("tenants").select("id,name"),
    ]);
    if (r.error) toast({ title: "Could not load releases", description: r.error.message, variant: "destructive" });
    if (a.error) toast({ title: "Could not load agents", description: a.error.message, variant: "destructive" });
    const rel: Release[] = r.data || [];
    setReleases(rel);

    setAgents(a.data || []);
    try { setTenantPlans(Object.fromEntries((await plansApi.usage()).map((u) => [u.tenant_id, u]))); } catch { setTenantPlans({}); }
    setTenants(Object.fromEntries((t.data || []).map((x: { id: string; name: string }) => [x.id, x.name])));
    setLoading(false);
  }, [toast]);
  useEffect(() => { load(); }, [load]);
  // preselect the newest release once the list is loaded
  useEffect(() => { if (!version && releases[0]) { setVersion(releases[0].version); setPlatform(releases[0].platform); } }, [releases, version]);

  // refresh while any update is in progress
  useEffect(() => {
    if (!agents.some((a) => a.update_status && ACTIVE.includes(a.update_status))) return;
    const id = setInterval(load, 30_000);
    return () => clearInterval(id);
  }, [agents, load]);

  // newest release per platform (the list is sorted newest first within each platform)
  const latestOf = (p: AgentPlatform) => releases.find((r) => r.platform === p)?.version;
  const latestFor = (a: Agent) => latestOf(agentPlatform(a.os_name));
  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return agents.filter((a) => !s || `${a.hostname} ${tenants[a.tenant_id] || ""} ${a.agent_version}`.toLowerCase().includes(s));
  }, [agents, tenants, q]);
  const chosen = agents.filter((a) => selected.has(a.id));
  // updates only reach agents that have the updater (1.0.2+); schedule changes apply to every agent
  const remoteOk = (a: Agent) => tenantPlans[a.tenant_id]?.remote_updates === true;
  const willUpdate = chosen.filter((a) => agentPlatform(a.os_name) === platform && remoteOk(a)
    && canSelfUpdate(a.agent_version, platform) && compareVersions(a.agent_version, version) < 0);

  const toggleAny = (id: string) => setSelected((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const allOn = rows.length > 0 && rows.every((a) => selected.has(a.id));
  const toggleAll = () => setSelected(allOn ? new Set() : new Set(rows.map((a) => a.id)));

  const run = async () => {
    if (!confirm) return;
    setBusy(true);
    const ids = chosen.map((a) => a.id);
    const res = confirm.kind === "update"
      ? await db.rpc("admin_request_agent_update", { p_agent_ids: ids, p_version: confirm.version, p_platform: confirm.platform })
      : confirm.kind === "auto"
        ? await db.rpc("admin_set_agent_auto_update", { p_agent_ids: ids, p_enabled: confirm.enabled })
        : confirm.kind === "schedule"
          ? await db.rpc("admin_set_agent_schedule", { p_heartbeat_s: hbSeconds, p_inventory_s: invSeconds, p_agent_ids: confirm.all ? null : ids })
          : await db.rpc("admin_cancel_agent_update", { p_agent_ids: ids });
    setBusy(false);
    setConfirm(null);
    if (res.error) { toast({ title: "Not done", description: res.error.message, variant: "destructive" }); return; }
    const n = res.data as number;
    toast({
      title: confirm.kind === "update" ? `Update to ${confirm.version} queued for ${n} agent(s)`
        : confirm.kind === "auto" ? `Auto-update ${confirm.enabled ? "enabled" : "disabled"} for ${n} agent(s)`
        : confirm.kind === "schedule" ? `Schedule saved for ${n} agent(s)${confirm.all ? " and new agents" : ""}`
        : `Cancelled for ${n} agent(s)`,
      description: confirm.kind === "update" || confirm.kind === "schedule" ? "Agents pick it up on their next check-in." : undefined,
    });
    setSelected(new Set());
    load();
  };

  const statusCell = (a: Agent) => {
    if (!remoteOk(a))
      return <span className="text-xs text-muted-foreground">Remote updates need the Advance plan ({tenantPlans[a.tenant_id]?.name ?? "Free"} plan now)</span>;
    if (!canSelfUpdate(a.agent_version, agentPlatform(a.os_name)))
      return <span className="text-xs text-muted-foreground">Reinstall once with {SELF_UPDATE_MIN.windows}+ (GPO / install.cmd) to enable remote updates</span>;
    if (a.update_status && ACTIVE.includes(a.update_status))
      return <Badge variant="outline">{a.update_status} {a.update_target_version || latestFor(a)}</Badge>;
    if (a.update_status === "failed") return <Badge variant="destructive" title={a.update_message || ""}>failed: {a.update_message}</Badge>;
    if (a.update_status === "done") return <span className="text-xs text-emerald-600">{a.update_message}</span>;
    return null;
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Agent Management</h1>
          <p className="text-sm text-muted-foreground">Check-in and inventory schedule, and remote agent updates. Only releases signed with the Vulnerix release key are installed.</p>
        </div>
        <Button variant="outline" onClick={load} disabled={loading}><RefreshCw className="h-4 w-4 mr-2" />Refresh</Button>
      </div>

      {loading ? <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin" /></div> : (<>
        <Card>
          <CardHeader><CardTitle className="text-base">Schedule</CardTitle>
            <CardDescription>
              Agents check in to stay online and pick up update/refresh requests, and send a full inventory (software, network, disks, hotfixes)
              on the inventory interval. Vulnerability matching runs after every inventory. Current default: check-in {fmtInterval(defaults.heartbeat_s)},
              inventory {fmtInterval(defaults.inventory_s)}. Agents apply a change at their next check-in.
            </CardDescription></CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap items-end gap-4">
              <label className="text-sm space-y-1">
                <span className="block text-muted-foreground">Check-in every (minutes, 15–1440)</span>
                <Input className="h-9 w-28" type="number" min={15} max={1440} value={hbMin} onChange={(e) => setHbMin(e.target.value)} />
              </label>
              <label className="text-sm space-y-1">
                <span className="block text-muted-foreground">Inventory every (1–24 hours)</span>
                <div className="flex gap-2">
                  <Input className="h-9 w-24" type="number" min={invUnit === "minutes" ? 60 : 1} max={invUnit === "minutes" ? 1440 : 24} value={invValue} onChange={(e) => setInvValue(e.target.value)} />
                  <select className="h-9 rounded-md border border-input bg-background px-2 text-sm" value={invUnit} onChange={(e) => setInvUnit(e.target.value as "minutes" | "hours" | "days")}>
                    <option value="minutes">minutes</option><option value="hours">hours</option>
                  </select>
                </div>
              </label>
              <Button size="sm" disabled={!!scheduleError} onClick={() => setConfirm({ kind: "schedule", all: true })}>Apply to all agents</Button>
              <Button size="sm" variant="outline" disabled={!!scheduleError || selected.size === 0} onClick={() => setConfirm({ kind: "schedule", all: false })}>Apply to selected ({selected.size})</Button>
            </div>
            {scheduleError && <p className="text-xs text-destructive">{scheduleError}</p>}
            <p className="text-xs text-muted-foreground">Server jobs (NVD sync daily 02:00 IST, CERT-In sync daily 01:00 IST, NVD CPE lookups every 5 minutes) run from the server cron and are not changed here.</p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-base">Releases</CardTitle>
            <CardDescription>Windows: vulnerix-install\publish-agent-release.ps1, macOS: vulnerix-agent-mac\publish-mac-release.ps1. Choose the version to install; it only goes to agents of the same platform.</CardDescription></CardHeader>
          <CardContent className="p-0"><Table>
            <TableHeader><TableRow><TableHead className="w-10"></TableHead><TableHead>Platform</TableHead><TableHead>Version</TableHead><TableHead>Published</TableHead><TableHead>Size</TableHead><TableHead>Notes</TableHead></TableRow></TableHeader>
            <TableBody>
              {releases.map((r) => (
                <TableRow key={`${r.platform}-${r.version}`} className="cursor-pointer" onClick={() => pick(r)}>
                  <TableCell><input type="radio" name="release" checked={version === r.version && platform === r.platform} onChange={() => pick(r)} aria-label={`Select ${platformLabel(r.platform)} ${r.version}`} /></TableCell>
                  <TableCell>{platformLabel(r.platform)}</TableCell>
                  <TableCell className="font-medium">{r.version} {r.version === latestOf(r.platform) && <Badge className="ml-2">Latest</Badge>}</TableCell>
                  <TableCell className="text-xs">{new Date(r.created_at).toLocaleString()}</TableCell>
                  <TableCell className="text-xs">{r.size_bytes ? formatBytes(r.size_bytes) : "-"}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">{r.notes || ""}</TableCell>
                </TableRow>
              ))}
              {releases.length === 0 && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">No releases published yet</TableCell></TableRow>}
            </TableBody></Table></CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Agents</CardTitle>
            <CardDescription>{selected.size} selected{version ? ` · target ${platformLabel(platform)} ${version}` : ""}{selected.size > 0 && version ? ` · ${willUpdate.length} will update (others already on ${version} or newer)` : ""}</CardDescription>
            <div className="flex flex-wrap gap-2 pt-2">
              <div className="relative w-64">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input className="pl-9 h-9" placeholder="Search hostname, client, version" value={q} onChange={(e) => setQ(e.target.value)} />
              </div>
              <Button size="sm" disabled={!version || willUpdate.length === 0} onClick={() => setConfirm({ kind: "update", version, platform })}><Upload className="h-4 w-4 mr-2" />Update selected to {version ? `${platformLabel(platform)} ${version}` : "…"}</Button>
              <Button size="sm" variant="outline" disabled={selected.size === 0} onClick={() => setConfirm({ kind: "auto", enabled: true })}>Turn on auto-update</Button>
              <Button size="sm" variant="outline" disabled={selected.size === 0} onClick={() => setConfirm({ kind: "auto", enabled: false })}>Turn off auto-update</Button>
              <Button size="sm" variant="ghost" disabled={selected.size === 0} onClick={() => setConfirm({ kind: "cancel" })}>Cancel pending</Button>
            </div>
          </CardHeader>
          <CardContent className="p-0"><Table>
            <TableHeader><TableRow>
              <TableHead className="w-10"><input type="checkbox" checked={allOn} onChange={toggleAll} aria-label="Select all" /></TableHead>
              <TableHead>Hostname</TableHead><TableHead>Client</TableHead><TableHead>Version</TableHead><TableHead>Check-in / Inventory</TableHead><TableHead>Auto-update</TableHead><TableHead>Online</TableHead><TableHead>Update status</TableHead>
            </TableRow></TableHeader>
            <TableBody>
              {rows.map((a) => {
                const ok = canSelfUpdate(a.agent_version, agentPlatform(a.os_name));
                return (
                  <TableRow key={a.id} className={ok ? "" : "text-muted-foreground"}>
                    <TableCell><input type="checkbox" checked={selected.has(a.id)} onChange={() => toggleAny(a.id)} aria-label={`Select ${a.hostname}`} /></TableCell>
                    <TableCell className="font-medium">{a.hostname || a.id}</TableCell>
                    <TableCell>{tenants[a.tenant_id] || "-"}</TableCell>
                    <TableCell className="whitespace-nowrap">{a.agent_version || "-"}
                      {latestFor(a) && compareVersions(a.agent_version, latestFor(a)) < 0 && <Badge variant="outline" className="ml-2 border-amber-500 text-amber-600">behind</Badge>}</TableCell>
                    <TableCell className="text-xs whitespace-nowrap">{fmtInterval(a.heartbeat_interval_s)} / {fmtInterval(a.inventory_interval_s)}</TableCell>
                    <TableCell>{a.auto_update ? <Badge variant="outline">On</Badge> : <span className="text-xs text-muted-foreground">Off</span>}</TableCell>
                    <TableCell>{isAgentOnline(a) ? <Badge variant="outline" className="border-emerald-500 text-emerald-600">Online</Badge> : <span className="text-xs text-muted-foreground">Offline</span>}</TableCell>
                    <TableCell>{statusCell(a)}</TableCell>
                  </TableRow>
                );
              })}
              {rows.length === 0 && <TableRow><TableCell colSpan={8} className="text-center text-muted-foreground">No agents</TableCell></TableRow>}
            </TableBody></Table></CardContent>
        </Card>
      </>)}

      <AlertDialog open={!!confirm} onOpenChange={(o) => { if (!o) setConfirm(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {confirm?.kind === "update" ? `Update ${willUpdate.length} agent(s) to ${confirm.version}?`
                : confirm?.kind === "auto" ? `${confirm.enabled ? "Turn on" : "Turn off"} auto-update for ${chosen.length} agent(s)?`
                : confirm?.kind === "schedule" ? `Check-in every ${fmtInterval(hbSeconds)}, inventory every ${fmtInterval(invSeconds)} for ${confirm.all ? "all agents and new agents" : `${chosen.length} selected agent(s)`}?`
                : `Cancel pending updates for ${chosen.length} agent(s)?`}
            </AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="space-y-2 text-sm">
                {confirm?.kind === "update" && <p>Each agent downloads {confirm.version}, checks its signature and reinstalls itself silently on its next check-in (within about 5 minutes). The agent is offline for about a minute during the upgrade. Enrollment and history are kept.</p>}
                {confirm?.kind === "auto" && confirm.enabled && <p>These agents will install every new release automatically as soon as it is published as latest.</p>}
                {confirm?.kind === "schedule" && <p>Agents apply the new schedule at their next check-in. Shorter intervals mean fresher data but more load on PCs and the server.</p>}
                {!(confirm?.kind === "schedule" && confirm.all) && (
                  <p className="font-medium">{(confirm?.kind === "update" ? willUpdate : chosen).map((a) => `${a.hostname} (${a.agent_version})`).join(", ")}</p>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Back</AlertDialogCancel>
            <AlertDialogAction disabled={busy} onClick={(e) => { e.preventDefault(); run(); }}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Confirm"}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
