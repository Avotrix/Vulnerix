// Sample data for the public demo. The companies, people and PCs are invented.
// The CVEs in cves.json are real (descriptions and scores from the CVE Program records; CERT-In note
// numbers checked on cert-in.org.in). Only the "last modified" dates are moved, so the demo always looks current.
// Exploit data (epss, kev) is from EPSS by FIRST and the CISA KEV catalog, as of EXPLOIT_DATA_DATE.
import { tierOf } from "@/lib/fixFirst";
import type { MissingOsCve } from "@/lib/osUpdates";
import cves from "./cves.json";

export type Row = Record<string, unknown>;
interface Cve {
  cvss: number; severity: string; vector: string; published: string; fixed: string; description: string;
  certIn?: string; certInSeverity?: string;
  epss: number | null; kev?: { added: string; due: string | null; ransomware: boolean };
}
const EXPLOIT_DATA_DATE = "2026-12-30";
export const CVES = cves as Record<string, Cve>;

const DAY = 86_400_000;
const ago = (days: number) => new Date(Date.now() - days * DAY).toISOString();
const date = (days: number) => ago(days).slice(0, 10);
const nvd = (id: string) => `https://nvd.nist.gov/vuln/detail/${id}`;
const certInUrl = (id: string) => `https://www.cert-in.org.in/s2cMainServlet?pageid=PUBVLNOTES01&VLCODE=${id}`;

export const DEMO_EMAIL = "demo@example.com";
export const DEMO_ORG = "Demo Manufacturing";
export const DEMO_USER = {
  id: "00000000-0000-4000-8000-000000000001",
  email: DEMO_EMAIL,
  aud: "authenticated",
  role: "authenticated",
  app_metadata: {},
  user_metadata: { name: "Demo User", organization: DEMO_ORG },
  created_at: "2026-01-01T00:00:00Z",
};

// ---- Tech stack: vendor, product, version, [CVE, last modified N days ago] ----
type Product = [vendor: string, product: string, version: string, matches: [string, number][]];
export const PRODUCTS: Product[] = [
  ["Fortinet", "FortiOS", "7.2.6", [["CVE-2024-21762", 1], ["CVE-2024-23113", 48]]],
  ["Apache", "Tomcat", "9.0.98", [["CVE-2025-24813", 2]]],
  ["Microsoft", "SharePoint Server 2019", "16.0.10417.20018", [["CVE-2025-53770", 3], ["CVE-2025-49704", 35], ["CVE-2025-53771", 66]]],
  ["Google", "Chrome", "137.0.7151.55", [["CVE-2025-10585", 1], ["CVE-2025-6558", 5], ["CVE-2025-6554", 40], ["CVE-2025-5419", 97]]],
  ["Apache", "HTTP Server", "2.4.58", [["CVE-2024-38475", 4], ["CVE-2024-38476", 72], ["CVE-2024-38474", 101], ["CVE-2024-40898", 130]]],
  ["Ivanti", "Connect Secure", "22.7R2.4", [["CVE-2025-22457", 12], ["CVE-2025-0282", 105]]],
  ["Palo Alto Networks", "PAN-OS", "11.1.2", [["CVE-2024-3400", 20], ["CVE-2024-0012", 75], ["CVE-2024-9474", 75]]],
  ["Citrix", "NetScaler ADC", "14.1-43.50", [["CVE-2025-5777", 6], ["CVE-2025-6543", 44]]],
  ["OpenBSD", "OpenSSH", "9.6p1", [["CVE-2024-6387", 9], ["CVE-2025-26466", 5], ["CVE-2025-26465", 110]]],
  ["PostgreSQL", "PostgreSQL", "16.3", [["CVE-2025-1094", 3], ["CVE-2024-7348", 135]]],
  ["Jenkins", "Jenkins", "2.441", [["CVE-2024-23897", 28], ["CVE-2024-43044", 140]]],
  ["Veeam", "Backup & Replication", "12.1.2.172", [["CVE-2025-23120", 52], ["CVE-2024-40711", 80]]],
  ["VMware", "vCenter Server", "8.0 U2", [["CVE-2024-37079", 58]]],
  ["Redis", "Redis", "7.2.5", [["CVE-2025-49844", 15]]],
  ["F5", "NGINX", "1.26.1", [["CVE-2025-23419", 2], ["CVE-2024-7347", 115]]],
  ["OpenSSL", "OpenSSL", "3.0.13", [["CVE-2025-9230", 25], ["CVE-2024-13176", 70]]],
  ["Notepad++", "Notepad++", "8.8.1", [["CVE-2025-49144", 6]]],
  ["curl", "curl", "8.10.1", [["CVE-2025-0167", 6], ["CVE-2024-11053", 125]]],
];

const techStack = (): Row[] =>
  PRODUCTS.map(([vendor, product_name, version], i) => ({
    id: `demo-ts-${i + 1}`, vendor, product_name, version, org_name: DEMO_ORG,
    email_id: DEMO_EMAIL, email_list: i % 3 === 0 ? "it@example.com,security@example.com" : "security@example.com",
    created_at: ago(180 + i),
  }));

const techStackResults = (): Row[] =>
  PRODUCTS.flatMap(([vendor, product_name, version, matches]) =>
    matches.flatMap(([id, days]) => {
      const c = CVES[id];
      const base = {
        vendor, product_name, version, org_name: DEMO_ORG, email_id: DEMO_EMAIL, cve_match: id,
        description: c.description, cvss_score: c.cvss, attack_vector: c.vector, last_modified: ago(days), created_at: ago(days),
      };
      const rows: Row[] = [{ ...base, id: `demo-${id}`, source: "nvd", severity_cve: c.severity, cert_in: null, severity_cert_in: null, reference_url: nvd(id) }];
      if (c.certIn) {
        rows.push({ ...base, id: `demo-${c.certIn}`, source: "cert_in", severity_cve: c.severity, cert_in: c.certIn, severity_cert_in: c.certInSeverity, reference_url: certInUrl(c.certIn) });
      }
      return rows;
    }),
  );

// ---- Clients and PCs ----
const TENANTS = [
  { id: "demo-client-1", name: DEMO_ORG },
  { id: "demo-client-2", name: "Demo Clinic" },
  { id: "demo-client-3", name: "Demo Finance" },
];

type Software = {
  name: string; version: string; publisher: string; mapped?: string; cves?: string[];
  status?: "skipped" | "not_mapped"; reason?: string;
};
const CHROME: Software = { name: "Google Chrome", version: "137.0.7151.55", publisher: "Google LLC", mapped: "google:chrome", cves: ["CVE-2025-10585", "CVE-2025-6558", "CVE-2025-6554", "CVE-2025-5419"] };
const WINRAR: Software = { name: "WinRAR 7.11 (64-bit)", version: "7.11.0", publisher: "win.rar GmbH", mapped: "rarlab:winrar", cves: ["CVE-2025-8088", "CVE-2025-6218"] };
const SEVENZIP: Software = { name: "7-Zip 24.08 (x64)", version: "24.08", publisher: "Igor Pavlov", mapped: "7-zip:7-zip", cves: ["CVE-2025-0411"] };
const NPP: Software = { name: "Notepad++ (64-bit x64)", version: "8.8.1", publisher: "Notepad++ Team", mapped: "notepad-plus-plus:notepad++", cves: ["CVE-2025-49144"] };
const PUTTY: Software = { name: "PuTTY release 0.80 (64-bit)", version: "0.80.0.0", publisher: "Simon Tatham", mapped: "putty:putty", cves: ["CVE-2024-31497"] };
const GIT: Software = { name: "Git", version: "2.45.0", publisher: "The Git Development Community", mapped: "git-scm:git", cves: ["CVE-2024-32002", "CVE-2025-48384"] };
const VCREDIST: Software = { name: "Microsoft Visual C++ 2015-2022 Redistributable (x64)", version: "14.40.33810.0", publisher: "Microsoft Corporation", status: "skipped", reason: "runtime: Visual C++ redistributable" };
const DOTNET: Software = { name: "Microsoft .NET Runtime - 8.0.10 (x64)", version: "64.40.21566", publisher: "Microsoft Corporation", status: "skipped", reason: "runtime: .NET" };
const ERP: Software = { name: "Demo ERP Client", version: "4.2.0", publisher: "Demo Software", status: "not_mapped", reason: "not found in the NVD CPE dictionary" };
const SSHD: Software = { name: "openssh-server", version: "9.6p1", publisher: "Linux package", mapped: "openbsd:openssh", cves: ["CVE-2024-6387", "CVE-2025-26465", "CVE-2025-26466"] };
const SUDO: Software = { name: "sudo", version: "1.9.15p5", publisher: "Linux package", mapped: "sudo_project:sudo", cves: ["CVE-2025-32463"] };
const CURL: Software = { name: "curl", version: "8.5.0", publisher: "Linux package", mapped: "haxx:curl", cves: ["CVE-2024-11053", "CVE-2025-0167"] };
const POSTGRES: Software = { name: "postgresql-16", version: "16.3", publisher: "Linux package", mapped: "postgresql:postgresql", cves: ["CVE-2025-1094", "CVE-2024-7348"] };
const REDIS: Software = { name: "redis-server", version: "7.2.5", publisher: "Linux package", mapped: "redis:redis", cves: ["CVE-2025-49844"] };
const LIBSSL: Software = { name: "libssl3t64", version: "3.0.13", publisher: "Linux package", mapped: "openssl:openssl", cves: ["CVE-2025-9230", "CVE-2024-13176"] };

type Os = "win11" | "server" | "mac" | "ubuntu";
const OS: Record<Os, Row> = {
  win11: { os_name: "Microsoft Windows 11 Pro", os_build: "26100.7623", os_display_version: "24H2", os_edition: "Professional", manufacturer: "Dell Inc.", model: "Latitude 5450", cpu: "Intel(R) Core(TM) Ultra 5 135U", cpu_cores: 12, logical_processors: 14, total_memory_bytes: 16 * 1024 ** 3 },
  server: { os_name: "Microsoft Windows Server 2022 Standard", os_build: "20348.4648", os_display_version: "21H2", os_edition: "ServerStandard", manufacturer: "HPE", model: "ProLiant DL360 Gen11", cpu: "Intel(R) Xeon(R) Silver 4410Y", cpu_cores: 12, logical_processors: 24, total_memory_bytes: 64 * 1024 ** 3 },
  mac: { os_name: "macOS Sequoia", os_build: "24F74", os_display_version: "15.5", manufacturer: "Apple Inc.", model: "MacBook Air (M3)", cpu: "Apple M3", cpu_cores: 8, logical_processors: 8, total_memory_bytes: 16 * 1024 ** 3 },
  ubuntu: { os_name: "Ubuntu 24.04 LTS", os_build: "6.8.0-31-generic", os_display_version: "24.04", manufacturer: "VMware, Inc.", model: "VMware Virtual Platform", cpu: "Intel(R) Xeon(R) Silver 4410Y", cpu_cores: 4, logical_processors: 4, total_memory_bytes: 8 * 1024 ** 3 },
};
const LATEST_AGENT: Record<string, string> = { windows: "1.0.3", macos: "1.0.0", linux: "1.0.0" };

/** seen: days since the last contact, 0 = online now. */
type Pc = { host: string; client: number; os: Os; user: string; seen: number; agent?: string; build?: string; retired?: boolean; software: Software[] };
export const PCS: Pc[] = [
  { host: "DEMO-MFG-PC01", client: 0, os: "win11", user: "DEMO\\asha", seen: 0, software: [CHROME, WINRAR, SEVENZIP, NPP, VCREDIST, DOTNET, ERP] },
  { host: "DEMO-MFG-PC02", client: 0, os: "win11", user: "DEMO\\ravi", seen: 0, agent: "1.0.2", build: "26100.7171", software: [CHROME, PUTTY, GIT, NPP, VCREDIST] },
  { host: "DEMO-MFG-SRV01", client: 0, os: "server", user: "DEMO\\svc-backup", seen: 0, software: [SEVENZIP, NPP, PUTTY, VCREDIST, DOTNET] },
  { host: "demo-mfg-web01", client: 0, os: "ubuntu", user: "ubuntu", seen: 0, software: [SSHD, SUDO, CURL, LIBSSL, REDIS] },
  { host: "DEMO-CLINIC-FRONTDESK", client: 1, os: "win11", user: "CLINIC\\reception", seen: 0, build: "26100.6899", software: [CHROME, WINRAR, VCREDIST, ERP] },
  { host: "demo-clinic-db01", client: 1, os: "ubuntu", user: "ubuntu", seen: 0, software: [SSHD, SUDO, POSTGRES, CURL, LIBSSL] },
  { host: "Demo-Finance-MacBook", client: 2, os: "mac", user: "meera", seen: 2, software: [CHROME] },
  { host: "DEMO-FIN-OLD-PC", client: 2, os: "win11", user: "FINANCE\\temp", seen: 41, retired: true, software: [CHROME, SEVENZIP] },
];

const platformOf = (os: Os) => (os === "mac" ? "macos" : os === "ubuntu" ? "linux" : "windows");
const pcId = (i: number) => `demo-pc-${i + 1}`;
const lastSeen = (pc: Pc) => (pc.seen === 0 ? new Date(Date.now() - 45_000).toISOString() : ago(pc.seen));

const agents = (): Row[] =>
  PCS.map((pc, i) => ({
    id: pcId(i), tenant_id: TENANTS[pc.client].id, machine_id: `demo-machine-${i + 1}`, hostname: pc.host,
    status: pc.retired ? "retired" : "active", agent_version: pc.agent ?? LATEST_AGENT[platformOf(pc.os)],
    update_target_version: null, auto_update: false, update_status: null, update_message: null, update_status_at: null,
    os_edition: null, os_architecture: pc.os === "mac" ? "arm64" : "x64", os_install_date: ago(400 + i), last_boot_time: ago(pc.seen + 3),
    serial_number: `DEMO-SN-${1001 + i}`, bios_version: "1.0 (demo)", domain: pc.user.includes("\\") ? pc.user.split("\\")[0].toLowerCase() + ".example.com" : null,
    part_of_domain: pc.user.includes("\\"), logged_on_user: pc.user, time_zone: "India Standard Time",
    last_ip: "203.0.113.10", ip_primary: `10.0.${pc.client + 1}.${20 + i}`, collection_errors: null,
    enrolled_at: ago(120 - i), last_seen_at: lastSeen(pc), last_inventory_at: lastSeen(pc), inventory_requested: false,
    heartbeat_interval_s: 900, inventory_interval_s: 86400, ...OS[pc.os], ...(pc.build && { os_build: pc.build }),
  }));

const perPc = (make: (s: Software, agent_id: string, i: number, pc: Pc) => Row[]) => (): Row[] =>
  PCS.flatMap((pc, i) => pc.software.flatMap((s, n) => make(s, pcId(i), n, pc)));

const installedSoftware = perPc((s, agent_id, n, pc) => [{
  id: n, agent_id, name: s.name, version: s.version, publisher: s.publisher, architecture: pc.os === "mac" ? "arm64" : "x64",
  scope: "machine", user_name: null, install_date: date(100 + n * 9), install_location: null,
}]);

const softwareScan = perPc((s, agent_id, n, pc) => [{
  id: n, agent_id, software_name: s.name, version: s.version, publisher: s.publisher, status: s.status ?? "matched",
  mapped_to: s.mapped ?? null, reason: s.reason ?? null, cve_count: s.cves?.length ?? 0, scanned_at: lastSeen(pc),
}]);

const assetVulns = perPc((s, agent_id, _n, pc) => (s.cves ?? []).map((id) => {
  const c = CVES[id];
  const [vendor, product] = (s.mapped ?? ":").split(":");
  return {
    id: `${agent_id}-${id}`, agent_id, software_name: s.name, version: s.version, vendor, product, source: "nvd", cve_match: id,
    severity: c.severity[0].toUpperCase() + c.severity.slice(1), cert_in: c.certIn ?? null, severity_cert_in: c.certInSeverity ?? null,
    description: c.description, cvss_score: c.cvss, last_modified: `${c.published}T00:00:00Z`, published: `${c.published}T00:00:00Z`,
    reference_url: nvd(id), low_confidence: false, scanned_at: lastSeen(pc),
  };
}));

const hotfixes = (): Row[] =>
  PCS.flatMap((pc, i) => platformOf(pc.os) !== "windows" ? [] : ["Security Update", "Update", "Security Update"].map((description, n) => ({
    id: n, agent_id: pcId(i), hotfix_id: `KB-DEMO-${n + 1}`, description, installed_on: date(60 + n * 30),
  })));

const enrollmentTokens = (): Row[] =>
  TENANTS.map((t, i) => ({
    id: `demo-token-${i + 1}`, tenant_id: t.id, label: "Office rollout", token_prefix: `vx_enr_demo${i + 1}`, created_at: ago(121),
    created_by: null, expires_at: ago(-30), max_uses: 10, use_count: PCS.filter((p) => p.client === i).length, revoked_at: null,
  }));

const userSettings = (): Row[] => [{
  id: "demo-settings", email_id: DEMO_EMAIL, user_id: DEMO_USER.id, org_name: DEMO_ORG, notification_level: "all", email_enabled: true,
  severities: ["Critical", "High"], digest_frequency: "daily", cron_schedule_type: "daily", cron_time: "09:00_AM", cron_day: "monday",
  auto_refresh_enabled: false, refresh_interval_minutes: null, reassurance_enabled: true,
}];

// ---- "Fix these first" ----
const threatIntel = (id: string) => {
  const { epss, kev } = CVES[id];
  return { cve_id: id, epss, kev: !!kev, kev_date_added: kev?.added ?? null, kev_due_date: kev?.due ?? null, kev_ransomware: !!kev?.ransomware };
};

/** Like the database function fix_first_candidates: one row per CVE and program version, active PCs only. */
const fixFirstCandidates = (): Row[] => {
  const row = (id: string, rest: Row) => ({ ...threatIntel(id), severity: CVES[id].severity, cvss_score: CVES[id].cvss, cert_in: CVES[id].certIn ?? null, ...rest });
  const installed = new Map<string, { software: Software; assets: { id: string; hostname: string }[] }>();
  PCS.forEach((pc, i) => {
    if (pc.retired) return;
    for (const software of pc.software) {
      const key = `${software.name}|${software.version}`;
      const entry = installed.get(key) ?? { software, assets: [] };
      entry.assets.push({ id: pcId(i), hostname: pc.host });
      installed.set(key, entry);
    }
  });
  return [
    ...PRODUCTS.flatMap(([vendor, product, version, matches]) =>
      matches.map(([id]) => row(id, { source: "tech_stack", vendor, product, version, assets: [] }))),
    ...[...installed.values()].flatMap(({ software, assets }) =>
      (software.cves ?? []).map((id) => row(id, { source: "asset", vendor: null, product: software.name, version: software.version, assets }))),
  ].filter((r) => tierOf(r));
};

// ---- End of support (dates of endoflife.date, January 2027) ----
const SUPPORT: Record<string, [label: string, cycle: string, ends: string, slug: string]> = {
  "FortiOS": ["FortiOS", "7.2", "2026-09-30", "fortios"],
  "Tomcat": ["Apache Tomcat", "9.0", "2027-03-31", "tomcat"],
  "Chrome": ["Google Chrome", "137", "2025-06-24", "chrome"],
  "PAN-OS": ["Palo Alto Networks PAN-OS", "11.1", "2027-05-03", "pan-os"],
  "PostgreSQL": ["PostgreSQL", "16", "2028-11-09", "postgresql"],
  "Backup & Replication": ["Veeam Backup & Replication", "12", "2027-02-28", "veeam-backup-and-replication"],
  "vCenter Server": ["VMware vCenter", "8.0", "2027-10-11", "vmware-vcenter"],
  "NGINX": ["nginx", "1.26", "2025-04-23", "nginx"],
  "win11": ["Microsoft Windows", "11-24h2-w", "2026-10-13", "windows"],
  "server": ["Microsoft Windows Server", "2022", "2031-10-14", "windows-server"],
  "ubuntu": ["Ubuntu", "24.04", "2029-05-31", "ubuntu"],
};
const supportStatus = (key: string): Row => {
  const found = SUPPORT[key];
  if (!found) return { status: null, label: null, cycle: null, ends_on: null, extended_until: null, link: null };
  const [label, cycle, ends_on, slug] = found;
  const days = (Date.parse(ends_on) - Date.now()) / 86_400_000;
  return { status: days < -1 ? "ended" : days <= 90 ? "soon" : "supported", label, cycle, ends_on, extended_until: null, link: `https://endoflife.date/${slug}` };
};

// ---- Missing Windows and macOS updates (fixed builds as stated in the CVEs) ----
const OS_CVES: (Pick<MissingOsCve, "cve_id" | "released" | "severity" | "cvss_score" | "description"> & { fixed: Partial<Record<Os, string>> })[] = [
  { cve_id: "CVE-2026-20805", released: "2026-01-13", severity: "MEDIUM", cvss_score: 5.5, fixed: { win11: "26100.7623", server: "20348.4648" },
    description: "Exposure of sensitive information to an unauthorized actor in Desktop Window Manager allows an authorized attacker to disclose information locally." },
  { cve_id: "CVE-2025-62215", released: "2025-11-11", severity: "HIGH", cvss_score: 7, fixed: { win11: "26100.7171", server: "20348.4405" },
    description: "Concurrent execution using shared resource with improper synchronization ('race condition') in Windows Kernel allows an authorized attacker to elevate privileges locally." },
  { cve_id: "CVE-2025-43300", released: "2025-08-21", severity: "CRITICAL", cvss_score: 10, fixed: { mac: "15.6.1" },
    description: "An out-of-bounds write issue was addressed with improved bounds checking. Processing a malicious image file may result in memory corruption." },
];
const osInstalled = (pc: Pc) => String(pc.os === "mac" ? OS.mac.os_display_version : pc.build ?? OS[pc.os].os_build);
const osMissing = (pc: Pc): MissingOsCve[] =>
  OS_CVES.flatMap(({ fixed, ...c }) =>
    fixed[pc.os] && osInstalled(pc).localeCompare(fixed[pc.os]!, "en", { numeric: true }) < 0 ? [{ ...c, fixed_in: fixed[pc.os]!, kev: true, kev_ransomware: false }] : []);
const osUpdates = (): Row[] =>
  PCS.flatMap((pc, i) => {
    if (pc.retired || pc.os === "ubuntu") return [];
    const missing = osMissing(pc);
    return [{
      agent_id: pcId(i), status: missing.length ? "overdue" : "up_to_date", reason: null, installed: osInstalled(pc),
      latest: OS_CVES.find((c) => c.fixed[pc.os])?.fixed[pc.os] ?? null, since: missing.map((c) => c.released).sort()[0] ?? null,
      cves: missing.length, exploited: missing.length,
    }];
  });

/** Tables the demo can read. Rows are built on every read, so "online" and "2 days ago" stay true. */
export const TABLES: Record<string, () => Row[]> = {
  tech_stack: techStack,
  tech_stack_results: techStackResults,
  tenants: () => TENANTS.map((t) => ({ ...t, created_at: ago(125) })),
  agents,
  installed_software: installedSoftware,
  asset_software_scan: softwareScan,
  asset_vuln_results: assetVulns,
  hotfixes,
  enrollment_tokens: enrollmentTokens,
  user_settings: userSettings,
  user_roles: () => [],
  threat_intel_sources: () => ["kev", "epss"].map((source) => ({ source, data_date: EXPLOIT_DATA_DATE, updated_at: ago(0) })),
};

const activePcs = (client?: number) => PCS.filter((p) => !p.retired && (client === undefined || p.client === client)).length;
const FREE = { plan: "free", name: "Free", asset_limit: 25, report_frequency: "monthly", support_hours: null, remote_updates: false };

/** Database functions the demo answers. */
export const FUNCTIONS: Record<string, (args: Row) => unknown> = {
  can_use_assets: () => true,
  fix_first_candidates: fixFirstCandidates,
  tech_stack_support: () => techStack().map((t) => ({ ...t, product: t.product_name, ...supportStatus(String(t.product_name)) })),
  asset_os_support: () => PCS.map((pc, i) => ({ agent_id: pcId(i), ...supportStatus(pc.os) })).filter((s: Row) => s.status),
  asset_os_updates: osUpdates,
  asset_os_missing_cves: ({ p_agent_id }) => PCS.flatMap((pc, i) => (pcId(i) === p_agent_id ? osMissing(pc) : [])),
  asset_software_support: ({ p_agent_id }) => {
    const pc = PCS.find((_, i) => pcId(i) === p_agent_id);
    return pc && pc.os !== "ubuntu" && pc.software.includes(CHROME) ? [{ software_name: CHROME.name, version: CHROME.version, ...supportStatus("Chrome") }] : [];
  },
  cve_threat_intel_for: ({ p_cve_ids }) => (p_cve_ids as string[]).filter((id) => CVES[id]).map(threatIntel),
  asset_counts: () => PCS.map((pc, i) => ({
    agent_id: pcId(i), software_count: pc.software.length, vuln_count: pc.software.reduce((n, s) => n + (s.cves?.length ?? 0), 0),
  })),
  agent_latest_version: ({ p_platform }) => LATEST_AGENT[String(p_platform)] ?? null,
  agent_latest_release: () => null,
  agent_release_notes: () => [
    { version: "1.0.3", platform: "windows", notes: "Maintenance release. Same features as 1.0.2.", created_at: ago(30), size_bytes: null },
  ],
  tenant_plan_usage: () => TENANTS.map((t, i) => ({ ...FREE, tenant_id: t.id, tenant_name: t.name, assets_used: activePcs(i) })),
  profile_plan_usage: () => ({ plan: "free", name: "Free", asset_limit: 25, assets_used: activePcs() }),
  my_entitlements: () => ({ ...FREE, tenant_id: TENANTS[0].id, tenant_name: TENANTS[0].name }),
  enrollment_token_usage: ({ p_tenant_id }) => {
    const i = TENANTS.findIndex((t) => t.id === p_tenant_id);
    return { [`demo-token-${i + 1}`]: PCS.filter((p) => p.client === i).map((p) => ({ hostname: p.host, at: ago(120) })) };
  },
  get_ai_key_meta: () => [],
  get_asset_detail: ({ p_agent_id }) => {
    const agent = agents().find((a) => a.id === p_agent_id);
    if (!agent) return null;
    const windows = platformOf(PCS[Number(String(agent.id).split("-").pop()) - 1].os) === "windows";
    const total = 512 * 1024 ** 3;
    return {
      agent, tenant_name: TENANTS.find((t) => t.id === agent.tenant_id)?.name ?? "", snapshot_collected_at: agent.last_seen_at, snapshot_received_at: agent.last_seen_at,
      snapshot: {
        networkAdapters: [{ name: windows ? "Ethernet" : "en0", description: "Network adapter (demo)", macAddress: "02:00:00:00:00:01", ipAddresses: [agent.ip_primary], gateways: [String(agent.ip_primary).replace(/\d+$/, "1")], dnsServers: ["10.0.0.53"] }],
        disks: [{ name: windows ? "C:" : "/", fileSystem: windows ? "NTFS" : "ext4", totalBytes: total, freeBytes: total * 0.42 }],
      },
    };
  },
};

/** A sample of what the AI Remediation button returns, built from the CVE record. No AI is called. */
export const sampleRemediation = ({ cve_id, installed_version, vendor, product }: Row) => {
  const c = CVES[String(cve_id)];
  if (!c) return { error: "not_found", detail: "No sample remediation for this advisory." };
  return {
    provider: "sample", installed_version, fix_version: c.fixed, references: [nvd(String(cve_id))],
    remediation: [
      "**Why it is vulnerable**", c.description,
      "**Impact**", `CVSS ${c.cvss} (${c.severity}). Attack vector: ${c.vector.toLowerCase()}.`,
      "**How to fix**",
      `1. Back up the ${vendor} ${product} configuration and plan a short maintenance window.`,
      `2. Upgrade from ${installed_version} to ${c.fixed} or later.`,
      "3. Until then, limit access to trusted networks and check the logs for signs of misuse.",
      "4. Refresh your tech stack in Vulnerix to confirm that the advisory is gone.",
    ].join("\n"),
  };
};
