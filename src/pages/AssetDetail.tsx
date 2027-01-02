import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { AlertTriangle, ArrowLeft, Download, Loader2, RefreshCw, Search, ShieldAlert, Trash2 } from "lucide-react";
import { ExploitBadges } from "@/components/ExploitBadges";
import { useThreatIntel } from "@/hooks/useFixFirst";
import { SupportBadge } from "@/components/SupportBadge";
import { OsUpdateBadge } from "@/components/OsUpdateBadge";
import { MissingOsUpdates } from "@/components/MissingOsUpdates";
import { useAssetOsSupport, useAssetSoftwareSupport } from "@/hooks/useSupport";
import { useOsUpdates } from "@/hooks/useOsUpdates";
import DashboardLayout from "@/components/layout/DashboardLayout";
import WhatsNewDialog from "@/components/modals/WhatsNewDialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { useToast } from "@/hooks/use-toast";
import { downloadAssetSoftwareReport, downloadAssetVulnReport } from "@/lib/reports";
import {
  AssetDetail as AssetDetailType,
  AssetVuln,
  assetsApi,
  compareVersions,
  formatBytes,
  Hotfix,
  InstalledSoftware,
  agentPlatform,
  isAgentOnline,
  ScanStatus,
  SoftwareScan,
} from "@/lib/assetsApi";

const Field = ({ label, value }: { label: string; value: unknown }) => (
  <div>
    <p className="text-xs text-muted-foreground">{label}</p>
    <p className="text-sm font-medium break-words">{value === null || value === undefined || value === "" ? "—" : String(value)}</p>
  </div>
);

const SCAN_LABEL: Record<ScanStatus, string> = {
  matched: "Matched (CVEs found)",
  mapped_no_cves: "Mapped, no CVEs",
  not_mapped: "Not mapped",
  skipped: "Skipped",
  not_checked: "Not checked",
};

const sevClass = (sev?: string | null) => {
  switch ((sev || "").toLowerCase()) {
    case "critical": return "bg-red-600 text-white";
    case "high": return "bg-orange-500 text-white";
    case "medium": return "bg-yellow-500 text-black";
    case "low": return "bg-blue-500 text-white";
    default: return "bg-muted text-foreground";
  }
};

const nvdUrl = (id?: string | null) => (id && /^CVE-\d{4}-\d{4,}$/i.test(id) ? `https://nvd.nist.gov/vuln/detail/${id.toUpperCase()}` : null);
const safeUrl = (u?: string | null) => (u && /^https?:\/\//i.test(u) ? u : null);
const fmtDate = (v?: string | null) => (v ? new Date(v).toLocaleString() : "—");

const errorList = (v: unknown): string[] => {
  if (!v) return [];
  if (Array.isArray(v)) return v.map((e) => (typeof e === "string" ? e : JSON.stringify(e)));
  if (typeof v === "object") return Object.entries(v as Record<string, unknown>).map(([k, e]) => `${k}: ${typeof e === "string" ? e : JSON.stringify(e)}`);
  return [String(v)];
};

const AssetDetail = () => {
  const { agentId = "" } = useParams();
  const { toast } = useToast();
  const navigate = useNavigate();
  const [detail, setDetail] = useState<AssetDetailType | null>(null);
  const [software, setSoftware] = useState<InstalledSoftware[]>([]);
  const [hotfixes, setHotfixes] = useState<Hotfix[]>([]);
  const [vulns, setVulns] = useState<AssetVuln[]>([]);
  const [scans, setScans] = useState<SoftwareScan[]>([]);
  const [vulnSearch, setVulnSearch] = useState("");
  const [scanning, setScanning] = useState(false);
  const [statusFilter, setStatusFilter] = useState<ScanStatus | null>(null);
  const [showAllAdapters, setShowAllAdapters] = useState(false);
  const [latestAgent, setLatestAgent] = useState<string | null>(null);
  const [whatsNew, setWhatsNew] = useState(false);
  const osName = detail?.agent?.os_name ?? null;
  const isMac = agentPlatform(osName) === "macos";
  const isLinux = agentPlatform(osName) === "linux";
  // Mac and Windows agents are versioned separately
  useEffect(() => {
    if (!detail) return;
    assetsApi.latestAgentVersion(agentPlatform(osName)).then(setLatestAgent);
  }, [detail, osName]);
  const [vulnRange, setVulnRange] = useState<"7" | "30" | "90" | "all">("all");
  const [vulnSoftware, setVulnSoftware] = useState<string | null>(null);
  const [vulnSeverity, setVulnSeverity] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const vulnCveIds = useMemo(() => vulns.flatMap((v) => (v.cve_match ? [v.cve_match] : [])), [vulns]);
  const threatIntel = useThreatIntel(vulnCveIds);
  const osSupport = useAssetOsSupport().data;
  const osUpdate = useOsUpdates().data?.find((u) => u.agent_id === agentId);
  const { data: softwareSupport = [] } = useAssetSoftwareSupport(agentId);
  const supportOf = useMemo(() => new Map(softwareSupport.map((s) => [`${s.software_name}|${s.version}`, s])), [softwareSupport]);

  const load = useCallback(async () => {
    try {
      const [d, s, h, v, sc] = await Promise.all([
        assetsApi.getAssetDetail(agentId),
        assetsApi.listSoftware(agentId),
        assetsApi.listHotfixes(agentId),
        assetsApi.listVulns(agentId),
        assetsApi.listScan(agentId),
      ]);
      setDetail(d);
      setSoftware(s);
      setHotfixes(h);
      setVulns(v);
      setScans(sc);
    } catch (e) {
      toast({ title: "Could not load asset", description: (e as Error).message, variant: "destructive" });
    } finally {
      setLoading(false);
    }
  }, [agentId, toast]);

  useEffect(() => {
    load();
  }, [load]);

  const [reporting, setReporting] = useState<"vulns" | "software" | null>(null);
  const report = async (kind: "vulns" | "software") => {
    if (!detail) return;
    setReporting(kind);
    try {
      if (kind === "vulns") await downloadAssetVulnReport(detail.agent, detail.tenant_name, vulns);
      else await downloadAssetSoftwareReport(detail.agent, detail.tenant_name, software, scans);
    } catch (e) {
      toast({ title: "Report failed", description: (e as Error).message, variant: "destructive" });
    } finally {
      setReporting(null);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return software;
    return software.filter((s) => `${s.name} ${s.version || ""} ${s.publisher || ""}`.toLowerCase().includes(q));
  }, [software, search]);

  const refresh = async () => {
    setBusy(true);
    try {
      await assetsApi.requestInventory(agentId);
      toast({ title: "Inventory requested", description: "The agent will send a full inventory on its next heartbeat." });
    } catch (e) {
      toast({ title: "Request failed", description: (e as Error).message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const rescan = async () => {
    setScanning(true);
    try {
      const r = await assetsApi.rescan(agentId);
      const [v, sc] = await Promise.all([assetsApi.listVulns(agentId), assetsApi.listScan(agentId)]);
      setVulns(v);
      setScans(sc);
      toast({ title: "Re-scan complete", description: `${r.vulnerabilities} vulnerabilities across ${r.software} software entries.` });
    } catch (e) {
      toast({ title: "Re-scan failed", description: (e as Error).message, variant: "destructive" });
    } finally {
      setScanning(false);
    }
  };

  const retire = async () => {
    setBusy(true);
    try {
      await assetsApi.retireAgent(agentId);
      toast({ title: "Agent retired" });
      navigate("/assets");
    } catch (e) {
      toast({ title: "Retire failed", description: (e as Error).message, variant: "destructive" });
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await assetsApi.deleteAgent(agentId);
      toast({ title: "Asset deleted", description: "The PC can now be installed again as a fresh asset." });
      navigate("/assets");
    } catch (e) {
      toast({ title: "Delete failed", description: (e as Error).message, variant: "destructive" });
      setBusy(false);
    }
  };

  if (loading) {
    return (
      <DashboardLayout>
        <div className="flex items-center justify-center min-h-[400px]">
          <Loader2 className="h-8 w-8 animate-spin text-accent" />
        </div>
      </DashboardLayout>
    );
  }

  if (!detail) {
    return (
      <DashboardLayout>
        <Link to="/assets" className="text-sm text-accent flex items-center gap-1"><ArrowLeft className="h-4 w-4" /> Back to Assets</Link>
        <p className="mt-6 text-muted-foreground">Asset not found.</p>
      </DashboardLayout>
    );
  }

  const a = detail.agent;
  const online = isAgentOnline(a);
  const adapters = detail.snapshot?.networkAdapters || [];
  // Windows lists every filter driver bound to an adapter (WFP, QoS, Npcap, vSwitch extensions) and the
  // WAN miniports as separate "adapters" without addresses. Show real adapters with an IP first.
  const isDriverEntry = (n: { name?: string; description?: string }) =>
    /-\d{4}$/.test(n.name || "") || /wan miniport|virtual switch extension/i.test(n.description || "");
  const VIRTUAL_RE = /zerotier|vethernet|hyper-v|wsl|virtualbox|vmware|tap-|wireguard|tailscale|vpn|loopback|bluetooth/i;
  const realGw = (n: { gateways?: string[] }) => (n.gateways || []).some((g) => g && g !== "0.0.0.0" && g !== "25.255.255.254" && !g.includes(":"));
  const adapterRank = (n: { name?: string; description?: string; ipAddresses?: string[]; gateways?: string[] }) =>
    (n.ipAddresses || []).includes(a.ip_primary || "\u0000") ? 0
      : realGw(n) && !VIRTUAL_RE.test(`${n.name} ${n.description}`) ? 1
      : VIRTUAL_RE.test(`${n.name} ${n.description}`) ? 3 : 2;
  const mainAdapters = adapters.filter((n) => !isDriverEntry(n) && (n.ipAddresses || []).length > 0)
    .sort((x, y) => adapterRank(x) - adapterRank(y));
  const shownAdapters = showAllAdapters ? adapters : mainAdapters;
  const disks = detail.snapshot?.disks || [];
  const errors = errorList(a.collection_errors ?? detail.snapshot?.collectionErrors);

  return (
    <DashboardLayout>
      <div className="space-y-6">
        <Link to="/assets" className="text-sm text-accent flex items-center gap-1"><ArrowLeft className="h-4 w-4" /> Back to Assets</Link>
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div>
            <h1 className="text-3xl font-display font-bold text-foreground flex flex-wrap items-center gap-3">
              <span className="[overflow-wrap:anywhere]">{a.hostname || a.id}</span>
              {a.status === "retired" ? (
                <Badge variant="secondary">Retired</Badge>
              ) : (
                <Badge variant={online ? "default" : "outline"}>{online ? "Online" : "Offline"}</Badge>
              )}
            </h1>
            <p className="text-muted-foreground">{detail.tenant_name} · last seen {fmtDate(a.last_seen_at)}</p>
            <div className="flex flex-wrap items-center gap-2 mt-1 text-xs">
              <Badge variant="outline">Agent {a.agent_version || "unknown"}</Badge>
              {a.update_status && ["pending", "downloading", "installing"].includes(a.update_status) ? (
                <Badge variant="outline">Updating to {a.update_target_version || latestAgent} ({a.update_status})</Badge>
              ) : a.update_status === "failed" ? (
                <Badge variant="destructive" title={a.update_message || ""}>Update failed: {a.update_message}</Badge>
              ) : latestAgent && a.agent_version && compareVersions(a.agent_version, latestAgent) < 0 ? (
                <button type="button" onClick={() => setWhatsNew(true)} title="See what's new and how to update">
                  <Badge variant="outline" className="border-amber-500 text-amber-600 cursor-pointer hover:bg-amber-50">Update available: {latestAgent} · What's new</Badge>
                </button>
              ) : latestAgent ? <Badge variant="outline" className="border-emerald-500 text-emerald-600">Up to date</Badge> : null}
              <WhatsNewDialog open={whatsNew} onOpenChange={setWhatsNew} installed={a.agent_version} hostname={a.hostname} platform={agentPlatform(a.os_name)} />
              {a.auto_update && <Badge variant="outline">Auto-update on</Badge>}
            </div>
            <div className="flex flex-wrap gap-2 mt-3">
              <Button size="sm" variant="outline" disabled={!!reporting || vulns.length === 0} onClick={() => report("vulns")} title="Excel file with one row per CVE on this asset">
                {reporting === "vulns" ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Download className="h-4 w-4 mr-2" />} Download vulnerabilities
              </Button>
              <Button size="sm" variant="outline" disabled={!!reporting || software.length === 0} onClick={() => report("software")} title="Excel file with the installed software on this asset">
                {reporting === "software" ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Download className="h-4 w-4 mr-2" />} Download software
              </Button>
            </div>
          </div>
          {a.status === "active" && (
            <div className="flex flex-wrap gap-3">
              <Button data-demo-lock variant="outline" onClick={refresh} disabled={busy}>
                <RefreshCw className="h-4 w-4 mr-2" /> Refresh inventory now
              </Button>
              <Button data-demo-lock variant="outline" onClick={rescan} disabled={busy || scanning}>
                {scanning ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <ShieldAlert className="h-4 w-4 mr-2" />} Re-scan
              </Button>
              <AlertDialog>
                <AlertDialogTrigger asChild>
                  <Button data-demo-lock variant="destructive" disabled={busy}>
                    <Trash2 className="h-4 w-4 mr-2" /> Retire agent
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogHeader>
                    <AlertDialogTitle>Retire this agent?</AlertDialogTitle>
                    <AlertDialogDescription>
                      The agent will be told to stop reporting and the asset leaves the active list. This cannot be undone from the portal.
                    </AlertDialogDescription>
                  </AlertDialogHeader>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction onClick={retire}>Retire agent</AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </div>
          )}
          {(a.status === "retired" || a.status === "moved") && (
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button data-demo-lock variant="destructive" disabled={busy}>
                  <Trash2 className="h-4 w-4 mr-2" /> Delete permanently
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Delete this asset permanently?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Removes the asset and all its data (software, hotfixes, inventory history, vulnerabilities).
                    The same machine can then be installed again (install.cmd on Windows, install.sh on a Mac) and will appear as a fresh asset.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction onClick={remove}>Delete permanently</AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
        </div>

        <Tabs defaultValue="overview">
          <TabsList className="flex-wrap h-auto">
            <TabsTrigger value="overview">Overview</TabsTrigger>
            <TabsTrigger value="software">Software ({software.length})</TabsTrigger>
            <TabsTrigger value="hotfixes">{isMac ? "macOS updates" : isLinux ? "Package updates" : "Hotfixes"} ({hotfixes.length})</TabsTrigger>
            <TabsTrigger value="vulns">Vulnerabilities ({vulns.filter((v) => !v.low_confidence).length})</TabsTrigger>
            <TabsTrigger value="network">Network and disks</TabsTrigger>
            <TabsTrigger value="errors">Errors{errors.length ? ` (${errors.length})` : ""}</TabsTrigger>
          </TabsList>

          <TabsContent value="overview">
            <div className="rounded-lg border border-border bg-background p-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5">
              <div>
                <Field label="OS" value={a.os_name} />
                <div className="mb-1"><OsUpdateBadge update={osUpdate} /></div>
                <SupportBadge support={osSupport?.length ? osSupport.find((s) => s.agent_id === a.id) ?? null : undefined} />
              </div>
              <Field label={isLinux ? "Kernel" : "Build"} value={a.os_build} />
              <Field label="Version" value={a.os_display_version} />
              {!isMac && !isLinux && <Field label="Edition" value={a.os_edition} />}
              <Field label="Architecture" value={a.os_architecture} />
              <Field label="OS install date" value={fmtDate(a.os_install_date)} />
              <Field label="Last boot" value={fmtDate(a.last_boot_time)} />
              <Field label="Manufacturer" value={a.manufacturer} />
              <Field label="Model" value={a.model} />
              <Field label="Serial number" value={a.serial_number} />
              <Field label="BIOS" value={a.bios_version} />
              <Field label="CPU" value={a.cpu} />
              <Field label="Cores / logical" value={`${a.cpu_cores ?? "—"} / ${a.logical_processors ?? "—"}`} />
              <Field label="Memory" value={formatBytes(a.total_memory_bytes)} />
              <Field label="Domain" value={a.domain ? `${a.domain}${a.part_of_domain ? " (joined)" : ""}` : null} />
              <Field label="Logged on user" value={a.logged_on_user} />
              <Field label="Time zone" value={a.time_zone} />
              <Field label="Primary IP" value={a.ip_primary} />
              <Field label="Last connection IP" value={a.last_ip} />
              <Field label="Agent version" value={a.agent_version} />
              <Field label="Enrolled" value={fmtDate(a.enrolled_at)} />
              <Field label="Last inventory" value={fmtDate(a.last_inventory_at)} />
              <Field label="Inventory requested" value={a.inventory_requested ? "Yes" : "No"} />
              <Field label="Heartbeat interval" value={`${a.heartbeat_interval_s}s`} />
              <Field label="Machine ID" value={a.machine_id} />
            </div>
          </TabsContent>

          <TabsContent value="software" className="space-y-3">
            <div className="relative max-w-md">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input className="pl-9" placeholder="Search name, version, publisher" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
            <div className="rounded-lg border border-border bg-background">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Name</TableHead>
                    <TableHead>Version</TableHead>
                    <TableHead>Publisher</TableHead>
                    <TableHead>Arch</TableHead>
                    <TableHead>Installed</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.slice(0, 500).map((s, i) => (
                    <TableRow key={`${s.name}-${s.version}-${i}`}>
                      <TableCell className="font-medium">{s.name}</TableCell>
                      <TableCell>
                        <div>{s.version || "—"}</div>
                        <SupportBadge support={supportOf.get(`${s.name}|${s.version || ""}`)} problemsOnly />
                      </TableCell>
                      <TableCell>{s.publisher || "—"}</TableCell>
                      <TableCell>{s.architecture || "—"}</TableCell>
                      <TableCell>{s.install_date || "—"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <p className="text-xs text-muted-foreground">
              Showing {Math.min(filtered.length, 500)} of {filtered.length}. Refine the search to see more.
            </p>
          </TabsContent>

          <TabsContent value="hotfixes" className="space-y-4">
            {osUpdate && <MissingOsUpdates update={osUpdate} />}
            <div className="rounded-lg border border-border bg-background">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>{isMac || isLinux ? "Update" : "Hotfix"}</TableHead>
                    <TableHead>Description</TableHead>
                    <TableHead>Installed on</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {hotfixes.map((h) => (
                    <TableRow key={h.hotfix_id}>
                      <TableCell className="font-medium">{h.hotfix_id}</TableCell>
                      <TableCell>{h.description || "—"}</TableCell>
                      <TableCell>{h.installed_on || "—"}</TableCell>
                    </TableRow>
                  ))}
                  {hotfixes.length === 0 && (
                    <TableRow><TableCell colSpan={3} className="text-center text-muted-foreground">{isMac ? "No macOS updates reported" : isLinux ? "No package updates reported" : "No hotfixes reported"}</TableCell></TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          </TabsContent>

          <TabsContent value="vulns" className="space-y-4">
            {(() => {
              const q = vulnSearch.trim().toLowerCase();
              const allV = vulns.filter((v) => !v.low_confidence);
              const lowV = vulns.filter((v) => v.low_confidence);
              const pubOf = (v: AssetVuln) => v.published || v.last_modified;
              const inRange = (v: AssetVuln, r: string) => {
                if (r === "all") return true;
                const d = pubOf(v);
                return !!d && Date.now() - new Date(d).getTime() <= Number(r) * 86400000;
              };
              const sevOf = (v: AssetVuln) => (v.severity || v.severity_cert_in || "Unknown");
              const textOk = (v: AssetVuln) => !q || `${v.software_name} ${v.cve_match || ""} ${v.cert_in || ""} ${sevOf(v)}`.toLowerCase().includes(q);
              const base = allV.filter(textOk);
              const rangeCount = (r: string) => base.filter((v) => inRange(v, r) && (!vulnSoftware || v.software_name === vulnSoftware)).length;
              const inR = base.filter((v) => inRange(v, vulnRange));
              const bySoftware = Object.entries(inR.reduce<Record<string, number>>((m, v) => { m[v.software_name] = (m[v.software_name] || 0) + 1; return m; }, {})).sort((a, b) => b[1] - a[1]);
              const inRS = inR.filter((v) => !vulnSoftware || v.software_name === vulnSoftware);
              const SEVS = ["Critical", "High", "Medium", "Low", "Unknown"];
              const bySev = SEVS.map((s) => [s, inRS.filter((v) => sevOf(v).toLowerCase() === s.toLowerCase()).length] as const).filter(([, n]) => n > 0);
              const isExploited = (v: AssetVuln) => Number(!!v.cve_match && !!threatIntel.get(v.cve_match)?.kev);
              const fv = inRS
                .filter((v) => !vulnSeverity || sevOf(v).toLowerCase() === vulnSeverity.toLowerCase())
                .sort((a, b) => isExploited(b) - isExploited(a));  // stable sort: keeps the CVSS order within each group
              const flow = q ? lowV.filter((v) => `${v.software_name} ${v.cve_match || ""} ${v.cert_in || ""}`.toLowerCase().includes(q)) : lowV;
              const fs = q ? scans.filter((x) => `${x.software_name} ${x.status} ${x.mapped_to || ""} ${x.reason || ""}`.toLowerCase().includes(q)) : scans;
              const counts = (st: ScanStatus) => scans.filter((x) => x.status === st).length;
              const last = scans.reduce<string | null>((m, x) => (!m || x.scanned_at > m ? x.scanned_at : m), null);
              return (
                <>
                  <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                    <div className="relative max-w-md flex-1">
                      <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                      <Input className="pl-9" placeholder="Search software, CVE, CERT-In, severity, status" value={vulnSearch} onChange={(e) => setVulnSearch(e.target.value)} />
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {last ? `Last scan ${fmtDate(last)}` : "Not scanned yet. The scan runs after each inventory, or use Re-scan."}
                    </p>
                  </div>
                  {scans.length > 0 && (
                    <div className="flex flex-wrap gap-2 text-xs">
                      {(Object.keys(SCAN_LABEL) as ScanStatus[]).map((st) => (
                        <button key={st} type="button" onClick={() => setStatusFilter(statusFilter === st ? null : st)}>
                          <Badge variant={statusFilter === st ? "default" : "outline"} className="cursor-pointer">{SCAN_LABEL[st]}: {counts(st)}</Badge>
                        </button>
                      ))}
                    </div>
                  )}
                  {statusFilter && (
                    <div className="rounded-lg border border-border bg-background">
                      <div className="flex items-center justify-between px-4 py-2 text-sm font-medium">
                        <span>{SCAN_LABEL[statusFilter]}: {counts(statusFilter)} software</span>
                        <Button variant="ghost" size="sm" onClick={() => setStatusFilter(null)}>Close</Button>
                      </div>
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Software</TableHead>
                            <TableHead>Version</TableHead>
                            <TableHead>Publisher</TableHead>
                            <TableHead>Mapped to (vendor:product)</TableHead>
                            <TableHead>Reason</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {scans.filter((x) => x.status === statusFilter).slice(0, 1000).map((x, i) => (
                            <TableRow key={`${x.software_name}-${x.version}-${i}`}>
                              <TableCell className="font-medium">{x.software_name}</TableCell>
                              <TableCell>{x.version || "-"}</TableCell>
                              <TableCell>{x.publisher || "-"}</TableCell>
                              <TableCell>{x.mapped_to || "-"}</TableCell>
                              <TableCell className="text-muted-foreground">{x.reason || ""}</TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>
                  )}
                  <div className="rounded-lg border border-border bg-background p-4 space-y-3">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="text-muted-foreground w-20">Published</span>
                      {([["7", "Last 7 days"], ["30", "Last 30 days"], ["90", "Last 90 days"], ["all", "All"]] as const).map(([r, label]) => (
                        <button key={r} type="button" onClick={() => setVulnRange(r)}>
                          <Badge variant={vulnRange === r ? "default" : "outline"} className="cursor-pointer">{label}: {rangeCount(r)}</Badge>
                        </button>
                      ))}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="text-muted-foreground w-20">Severity</span>
                      {bySev.map(([s, n]) => (
                        <button key={s} type="button" onClick={() => setVulnSeverity(vulnSeverity === s ? null : s)}>
                          <Badge variant={vulnSeverity === s ? "default" : "outline"} className={`cursor-pointer ${vulnSeverity === s ? "" : sevClass(s)}`}>{s}: {n}</Badge>
                        </button>
                      ))}
                      {bySev.length === 0 && <span className="text-muted-foreground">none in this range</span>}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="text-muted-foreground w-20">Software</span>
                      {bySoftware.map(([s, n]) => (
                        <button key={s} type="button" onClick={() => setVulnSoftware(vulnSoftware === s ? null : s)}>
                          <Badge variant={vulnSoftware === s ? "default" : "outline"} className="cursor-pointer">{s}: {n}</Badge>
                        </button>
                      ))}
                      {(vulnSoftware || vulnSeverity) && (
                        <Button variant="ghost" size="sm" className="h-6 text-xs" onClick={() => { setVulnSoftware(null); setVulnSeverity(null); }}>Clear filters</Button>
                      )}
                    </div>
                  </div>
                  <div className="rounded-lg border border-border bg-background">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>CVE</TableHead>
                          <TableHead>Software</TableHead>
                          <TableHead>Version</TableHead>
                          <TableHead>Severity</TableHead>
                          <TableHead>CVSS</TableHead>
                          <TableHead>Published</TableHead>
                          <TableHead>Source</TableHead>
                          <TableHead>Description</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {fv.slice(0, 500).map((v, i) => {
                          const sev = v.severity || v.severity_cert_in;
                          return (
                            <TableRow key={`${v.software_name}-${v.cve_match}-${v.cert_in}-${v.source}-${i}`}>
                              <TableCell className="font-medium whitespace-nowrap">
                                {(() => {
                                  const href = v.cve_match ? nvdUrl(v.cve_match) : safeUrl(v.reference_url);
                                  const label = v.cve_match || v.cert_in || "-";
                                  return href ? <a href={href} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">{label}</a> : label;
                                })()}
                                {v.source === "cert_in" && v.cert_in && v.cve_match ? (
                                  safeUrl(v.reference_url) ? <a href={safeUrl(v.reference_url)!} target="_blank" rel="noopener noreferrer" className="block text-xs text-accent hover:underline">{v.cert_in}</a> : <span className="block text-xs text-muted-foreground">{v.cert_in}</span>
                                ) : null}
                                <span className="mt-1 flex flex-col items-start gap-1">
                                  <ExploitBadges intel={v.cve_match ? threatIntel.get(v.cve_match) : undefined} />
                                </span>
                              </TableCell>
                              <TableCell>{v.software_name}</TableCell>
                              <TableCell>{v.version || "—"}</TableCell>
                              <TableCell>{sev ? <Badge className={sevClass(sev)}>{sev}</Badge> : "—"}</TableCell>
                              <TableCell>{v.cvss_score ?? "—"}</TableCell>
                              <TableCell className="whitespace-nowrap">{pubOf(v) ? new Date(pubOf(v)!).toLocaleDateString() : "—"}</TableCell>
                              <TableCell>{v.source === "cert_in" ? "CERT-In" : "NVD"}</TableCell>
                              <TableCell className="max-w-md truncate" title={v.description || ""}>{v.description || "—"}</TableCell>
                            </TableRow>
                          );
                        })}
                        {fv.length === 0 && (
                          <TableRow><TableCell colSpan={8} className="text-center text-muted-foreground">No vulnerabilities found. See the scan status below to check what was covered.</TableCell></TableRow>
                        )}
                      </TableBody>
                    </Table>
                  </div>
                  <p className="text-xs text-muted-foreground">Showing {Math.min(fv.length, 500)} of {fv.length}, known exploited first, then highest CVSS.</p>
                  {flow.length > 0 && (
                    <>
                      <h3 className="font-semibold pt-2">Low confidence ({flow.length})</h3>
                      <p className="text-xs text-muted-foreground">These CVEs list the product without a specific version (wildcard), so they may not apply to this installed version. They are not counted in the totals above.</p>
                      <div className="rounded-lg border border-border bg-background">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>CVE</TableHead>
                              <TableHead>Software</TableHead>
                              <TableHead>Version</TableHead>
                              <TableHead>Severity</TableHead>
                              <TableHead>CVSS</TableHead>
                              <TableHead>Source</TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {flow.slice(0, 500).map((v, i) => {
                              const sev = v.severity || v.severity_cert_in;
                              const href = v.cve_match ? nvdUrl(v.cve_match) : safeUrl(v.reference_url);
                              const label = v.cve_match || v.cert_in || "-";
                              return (
                                <TableRow key={`low-${v.software_name}-${v.cve_match}-${v.cert_in}-${v.source}-${i}`}>
                                  <TableCell className="font-medium whitespace-nowrap">{href ? <a href={href} target="_blank" rel="noopener noreferrer" className="text-accent hover:underline">{label}</a> : label}</TableCell>
                                  <TableCell>{v.software_name}</TableCell>
                                  <TableCell>{v.version || "-"}</TableCell>
                                  <TableCell>{sev ? <Badge className={sevClass(sev)}>{sev}</Badge> : "-"}</TableCell>
                                  <TableCell>{v.cvss_score ?? "-"}</TableCell>
                                  <TableCell>{v.source === "cert_in" ? "CERT-In" : "NVD"}</TableCell>
                                </TableRow>
                              );
                            })}
                          </TableBody>
                        </Table>
                      </div>
                    </>
                  )}

                  <h3 className="font-semibold pt-2">Scan status per software</h3>
                  <div className="rounded-lg border border-border bg-background">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Software</TableHead>
                          <TableHead>Version</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead>Mapped to</TableHead>
                          <TableHead>CVEs</TableHead>
                          <TableHead>Note</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {fs.slice(0, 500).map((x, i) => (
                          <TableRow key={`${x.software_name}-${x.version}-${i}`}>
                            <TableCell className="font-medium">{x.software_name}</TableCell>
                            <TableCell>{x.version || "—"}</TableCell>
                            <TableCell><Badge variant={x.status === "matched" ? "destructive" : "outline"}>{SCAN_LABEL[x.status]}</Badge></TableCell>
                            <TableCell>{x.mapped_to || "—"}</TableCell>
                            <TableCell>{x.cve_count}</TableCell>
                            <TableCell className="text-muted-foreground">{x.reason || ""}</TableCell>
                          </TableRow>
                        ))}
                        {fs.length === 0 && (
                          <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">No scan data yet</TableCell></TableRow>
                        )}
                      </TableBody>
                    </Table>
                  </div>
                  <p className="text-xs text-muted-foreground">Showing {Math.min(fs.length, 500)} of {fs.length}. Matching uses the local NVD and CERT-In data only.</p>
                </>
              );
            })()}
          </TabsContent>

          <TabsContent value="network" className="space-y-6">
            <div className="rounded-lg border border-border bg-background p-6 space-y-4">
              <h3 className="font-semibold">Network adapters</h3>
              {adapters.length === 0 && <p className="text-sm text-muted-foreground">No adapters reported</p>}
              {adapters.length > mainAdapters.length && (
                <p className="text-xs text-muted-foreground">
                  Showing {shownAdapters.length} of {adapters.length}. {adapters.length - mainAdapters.length} entries are driver/filter bindings or adapters without an IP address.{" "}
                  <button type="button" className="text-accent hover:underline" onClick={() => setShowAllAdapters(!showAllAdapters)}>
                    {showAllAdapters ? "Hide them" : "Show all"}
                  </button>
                </p>
              )}
              {shownAdapters.map((n, i) => (
                <div key={i} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 border-t border-border pt-4 first:border-0 first:pt-0">
                  <div>
                    <Field label="Name" value={n.name} />
                    {(n.ipAddresses || []).includes(a.ip_primary || "\u0000") && <Badge className="mt-1">Primary</Badge>}
                    {!(n.ipAddresses || []).includes(a.ip_primary || "\u0000") && VIRTUAL_RE.test(`${n.name} ${n.description}`) && <Badge variant="outline" className="mt-1">Virtual</Badge>}
                  </div>
                  <Field label="Description" value={n.description} />
                  <Field label="MAC" value={n.macAddress} />
                  <Field label="IP addresses" value={n.ipAddresses?.join(", ")} />
                  <Field label="Gateways" value={n.gateways?.join(", ")} />
                  <Field label="DNS" value={n.dnsServers?.join(", ")} />
                </div>
              ))}
            </div>
            <div className="rounded-lg border border-border bg-background">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Disk</TableHead>
                    <TableHead>File system</TableHead>
                    <TableHead>Total</TableHead>
                    <TableHead>Free</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {disks.map((d, i) => (
                    <TableRow key={i}>
                      <TableCell className="font-medium">{d.name || "—"}</TableCell>
                      <TableCell>{d.fileSystem || "—"}</TableCell>
                      <TableCell>{formatBytes(d.totalBytes)}</TableCell>
                      <TableCell>{formatBytes(d.freeBytes)}</TableCell>
                    </TableRow>
                  ))}
                  {disks.length === 0 && (
                    <TableRow><TableCell colSpan={4} className="text-center text-muted-foreground">No disks reported</TableCell></TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          </TabsContent>

          <TabsContent value="errors">
            <div className="rounded-lg border border-border bg-background p-6">
              {errors.length === 0 ? (
                <p className="text-sm text-muted-foreground">No collection errors reported.</p>
              ) : (
                <ul className="list-disc pl-5 space-y-1 text-sm">
                  {errors.map((e, i) => <li key={i} className="break-words">{e}</li>)}
                </ul>
              )}
            </div>
          </TabsContent>
        </Tabs>
      </div>
    </DashboardLayout>
  );
};

export default AssetDetail;
