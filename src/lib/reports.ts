// Excel report downloads: full report for all assets (issue #37), per-asset vulnerabilities (#39)
// and per-asset software (#40). Only data the signed-in user can already read is fetched (same RLS as the pages).
import type { Workbook } from "exceljs";
import { supabase } from "@/integrations/supabase/client";
import { Agent, AssetVuln, InstalledSoftware, SoftwareScan, agentPlatform, assetsApi, isAgentOnline, platformLabel } from "./assetsApi";
import { OS_UPDATE_LABEL, type OsUpdate } from "./osUpdates";
import { chunkJoin, fileSafe, fileStamp, groupVulns, safeCell, severityCounts } from "./reportData";

type Row = Record<string, unknown>;
type Col = { header: string; key: string; width: number };

const fmt = (d?: string | null) => (d ? new Date(d).toLocaleString() : null);

async function newBook(): Promise<Workbook> {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = "Vulnerix";
  wb.created = new Date();
  return wb;
}

function addSheet(wb: Workbook, name: string, cols: Col[], rows: Row[]) {
  const ws = wb.addWorksheet(name, { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = cols;
  for (const r of rows) ws.addRow(Object.fromEntries(cols.map((c) => [c.key, safeCell(r[c.key])])));
  ws.getRow(1).font = { bold: true };
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
}

function addSummary(wb: Workbook, report: string, lines: [string, unknown][]) {
  const ws = wb.addWorksheet("Summary");
  ws.columns = [{ key: "k", width: 28 }, { key: "v", width: 90 }];
  ws.addRow(["Vulnerix", report]).font = { bold: true, size: 14 };
  ws.addRow([]);
  for (const [k, v] of lines) {
    const r = ws.addRow([k, safeCell(v)]);
    r.getCell(1).font = { bold: true };
  }
}

async function generatedBy(): Promise<string> {
  const { data } = await supabase.auth.getSession();
  return data.session?.user?.email || "";
}

async function save(wb: Workbook, fileName: string) {
  const buf = await wb.xlsx.writeBuffer();
  const url = URL.createObjectURL(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const isLinux = (a: Agent) => agentPlatform(a.os_name) === "linux";
const scanKey = (name: string, version: string | null) => `${name}\u0000${version || ""}`;

const SOFTWARE_COLS: Col[] = [
  { header: "Program", key: "name", width: 40 },
  { header: "Version", key: "version", width: 18 },
  { header: "Publisher", key: "publisher", width: 28 },
  { header: "Architecture", key: "architecture", width: 12 },
  { header: "Scope", key: "scope", width: 10 },
  { header: "User", key: "user_name", width: 16 },
  { header: "Install date", key: "install_date", width: 14 },
  { header: "Install location / package version", key: "install_location", width: 36 },
  { header: "Scan status", key: "status", width: 16 },
  { header: "Mapped to", key: "mapped_to", width: 36 },
  { header: "CVE count", key: "cve_count", width: 10 },
];

const VULN_COLS: Col[] = [
  { header: "Program", key: "software_name", width: 36 },
  { header: "Version", key: "version", width: 16 },
  { header: "Vendor", key: "vendor", width: 18 },
  { header: "Product", key: "product", width: 22 },
  { header: "CVE", key: "cve_match", width: 18 },
  { header: "Severity", key: "severity", width: 10 },
  { header: "CVSS", key: "cvss_score", width: 7 },
  { header: "CERT-In", key: "cert_in", width: 18 },
  { header: "CERT-In severity", key: "severity_cert_in", width: 14 },
  { header: "Published", key: "published", width: 20 },
  { header: "Last modified", key: "last_modified", width: 20 },
  { header: "Low confidence", key: "low_confidence", width: 10 },
  { header: "Source", key: "source", width: 10 },
  { header: "Link", key: "reference_url", width: 40 },
  { header: "Description", key: "description", width: 80 },
];

const ASSET_COLS: Col[] = [
  { header: "Hostname", key: "hostname", width: 24 },
  { header: "Client", key: "client", width: 20 },
];

const softwareRows = (sw: InstalledSoftware[], scans: SoftwareScan[], linux: boolean): Row[] => {
  const byKey = new Map(scans.map((s) => [scanKey(s.software_name, s.version), s]));
  return sw.map((s) => {
    const sc = byKey.get(scanKey(s.name, s.version));
    return {
      ...s,
      status: sc?.status ?? "not_checked",
      mapped_to: sc?.mapped_to ?? null,
      cve_count: sc?.cve_count ?? 0,
      
    };
  });
};

const vulnRows = (vs: AssetVuln[], linux: boolean): Row[] =>
  vs.map((v) => ({ ...v, published: fmt(v.published), last_modified: fmt(v.last_modified), low_confidence: v.low_confidence ? "yes" : "no" }));

const assetLines = (a: Agent, client: string): [string, unknown][] => [
  ["Asset", a.hostname || a.id],
  ["Client", client],
  ["Operating system", [a.os_name, a.os_display_version || a.os_build].filter(Boolean).join(" ")],
  ["Agent version", a.agent_version],
  ["Last seen", fmt(a.last_seen_at)],
  ["Last inventory", fmt(a.last_inventory_at)],
];

/** Issue #39: vulnerabilities of one asset, one row per CVE. */
export async function downloadAssetVulnReport(a: Agent, client: string, vulns: AssetVuln[]) {
  const wb = await newBook();
  const c = severityCounts(vulns);
  const linux = isLinux(a);
  addSummary(wb, "Asset vulnerability report", [
    ...assetLines(a, client),
    ["Generated at", new Date().toLocaleString()],
    ["Generated by", await generatedBy()],
    ["Vulnerabilities (distinct CVEs)", c.total],
    ["Critical / High / Medium / Low", `${c.critical} / ${c.high} / ${c.medium} / ${c.low}`],
    ["Programs with vulnerabilities", groupVulns(vulns).length],
  ]);
  addSheet(wb, "Vulnerabilities", VULN_COLS, vulnRows(vulns, linux));
  await save(wb, `vulnerix-${fileSafe(a.hostname || a.id)}-vulnerabilities_${fileStamp()}.xlsx`);
}

/** Issue #40: installed software of one asset. */
export async function downloadAssetSoftwareReport(a: Agent, client: string, software: InstalledSoftware[], scans: SoftwareScan[]) {
  const wb = await newBook();
  addSummary(wb, "Asset software report", [
    ...assetLines(a, client),
    ["Generated at", new Date().toLocaleString()],
    ["Generated by", await generatedBy()],
    ["Installed programs", software.length],
    ["Programs with vulnerabilities", scans.filter((s) => s.cve_count > 0).length],
  ]);
  addSheet(wb, "Software", SOFTWARE_COLS, softwareRows(software, scans, isLinux(a)));
  await save(wb, `vulnerix-${fileSafe(a.hostname || a.id)}-software_${fileStamp()}.xlsx`);
}

/** Issue #37: every asset in `agents` with its software and vulnerabilities, in one workbook. */
export async function downloadFullReport(agents: Agent[], tenantName: Record<string, string>, clientLabel: string, osUpdates: Map<string, OsUpdate>, onProgress?: (done: number, total: number) => void) {
  const assets: Row[] = [];
  const software: Row[] = [];
  const grouped: Row[] = [];
  const details: Row[] = [];
  const all: AssetVuln[] = [];
  let i = 0;
  for (const a of agents) {
    const [sw, scans, vulns] = await Promise.all([assetsApi.listSoftware(a.id), assetsApi.listScan(a.id), assetsApi.listVulns(a.id)]);
    const base = { hostname: a.hostname || a.id, client: tenantName[a.tenant_id] || "" };
    const linux = isLinux(a);
    const c = severityCounts(vulns);
    const update = osUpdates.get(a.id);
    all.push(...vulns);
    assets.push({
      ...base,
      status: a.status,
      online: isAgentOnline(a) ? "yes" : "no",
      platform: platformLabel(agentPlatform(a.os_name)),
      os: [a.os_name, a.os_display_version || a.os_build].filter(Boolean).join(" "),
      os_update: update ? OS_UPDATE_LABEL[update.status] : null,
      os_installed: update?.installed,
      os_latest: update?.latest,
      os_since: update?.since,
      agent_version: a.agent_version,
      ip: a.ip_primary || a.last_ip,
      user: a.logged_on_user,
      manufacturer: a.manufacturer,
      model: a.model,
      serial: a.serial_number,
      software: sw.length,
      cves: c.total,
      critical: c.critical,
      high: c.high,
      medium: c.medium,
      low: c.low,
      last_seen: fmt(a.last_seen_at),
      last_inventory: fmt(a.last_inventory_at),
      enrolled: fmt(a.enrolled_at),
      id: a.id,
    });
    for (const r of softwareRows(sw, scans, linux)) software.push({ ...base, ...r });
    for (const g of groupVulns(vulns)) {
      const parts = chunkJoin(g.cves);
      parts.forEach((p, n) =>
        grouped.push({
          ...base, ...g, count: g.cves.length, cves: p,
          part: parts.length > 1 ? `part ${n + 1}/${parts.length}` : null,
        }),
      );
    }
    for (const r of vulnRows(vulns, linux)) details.push({ ...base, ...r });
    onProgress?.(++i, agents.length);
  }
  const c = severityCounts(all);
  const wb = await newBook();
  addSummary(wb, "Assets report", [
    ["Client", clientLabel],
    ["Generated at", new Date().toLocaleString()],
    ["Generated by", await generatedBy()],
    ["Assets", agents.length],
    ["Installed programs (all assets)", software.length],
    ["Distinct CVEs (all assets)", c.total],
    ["Critical / High / Medium / Low", `${c.critical} / ${c.high} / ${c.medium} / ${c.low}`],
    ["Vulnerability rows (asset + CVE)", details.length],
    ["Sheets", "Assets, Software, Vulnerabilities (CVE IDs grouped per asset, program and version), Vulnerability details (one row per CVE)"],
  ]);
  addSheet(wb, "Assets", [
    ...ASSET_COLS,
    { header: "Status", key: "status", width: 9 },
    { header: "Online", key: "online", width: 8 },
    { header: "Platform", key: "platform", width: 9 },
    { header: "Operating system", key: "os", width: 32 },
    { header: "System updates", key: "os_update", width: 17 },
    { header: "Installed build", key: "os_installed", width: 14 },
    { header: "Latest build", key: "os_latest", width: 14 },
    { header: "Update missing since", key: "os_since", width: 19 },
    { header: "Agent version", key: "agent_version", width: 10 },
    { header: "IP", key: "ip", width: 15 },
    { header: "Logged-on user", key: "user", width: 18 },
    { header: "Manufacturer", key: "manufacturer", width: 16 },
    { header: "Model", key: "model", width: 18 },
    { header: "Serial", key: "serial", width: 16 },
    { header: "Programs", key: "software", width: 9 },
    { header: "CVEs", key: "cves", width: 7 },
    { header: "Critical", key: "critical", width: 8 },
    { header: "High", key: "high", width: 7 },
    { header: "Medium", key: "medium", width: 8 },
    { header: "Low", key: "low", width: 6 },
    { header: "Last seen", key: "last_seen", width: 20 },
    { header: "Last inventory", key: "last_inventory", width: 20 },
    { header: "Enrolled", key: "enrolled", width: 20 },
    { header: "Asset ID", key: "id", width: 20 },
  ], assets);
  addSheet(wb, "Software", [...ASSET_COLS, ...SOFTWARE_COLS], software);
  addSheet(wb, "Vulnerabilities", [
    ...ASSET_COLS,
    { header: "Program", key: "software_name", width: 36 },
    { header: "Version", key: "version", width: 16 },
    { header: "Vendor", key: "vendor", width: 18 },
    { header: "Product", key: "product", width: 22 },
    { header: "CVE count", key: "count", width: 10 },
    { header: "Highest severity", key: "severity", width: 12 },
    { header: "Highest CVSS", key: "cvss", width: 10 },
    { header: "CVE IDs", key: "cves", width: 100 },
    { header: "Part", key: "part", width: 10 },
    ], grouped);
  addSheet(wb, "Vulnerability details", [...ASSET_COLS, ...VULN_COLS], details);
  await save(wb, `vulnerix-assets_${fileSafe(clientLabel)}_${fileStamp()}.xlsx`);
}
