import { supabase } from "@/integrations/supabase/client";

// Typed wrappers for the agent/asset tables and RPCs. The generated types.ts does not
// know these objects, so the client is cast to an untyped shape here.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

export const AGENT_SERVER_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/agent-api`;

export interface AgentLog {
  id: number;
  at: string;
  client: string | null;
  actor: string | null;
  action: string;
  target_id: string | null;
  details: Record<string, unknown> | null;
}
export const MSI_BUCKET = "agent-installers";
export const MSI_OBJECT = "VulnerixAgent.msi";

export interface Tenant {
  id: string;
  name: string;
  created_at: string;
}

export interface Agent {
  id: string;
  tenant_id: string;
  machine_id: string;
  hostname: string | null;
  status: "active" | "retired" | "moved";
  agent_version: string | null;
  update_target_version: string | null;
  auto_update: boolean;
  update_status: "pending" | "downloading" | "installing" | "failed" | "done" | "cancelled" | null;
  update_message: string | null;
  update_status_at: string | null;
  os_name: string | null;
  os_build: string | null;
  os_display_version: string | null;
  os_edition: string | null;
  os_architecture: string | null;
  os_install_date: string | null;
  last_boot_time: string | null;
  manufacturer: string | null;
  model: string | null;
  serial_number: string | null;
  bios_version: string | null;
  cpu: string | null;
  cpu_cores: number | null;
  logical_processors: number | null;
  total_memory_bytes: number | null;
  domain: string | null;
  part_of_domain: boolean | null;
  logged_on_user: string | null;
  time_zone: string | null;
  last_ip: string | null;
  ip_primary: string | null;
  collection_errors: unknown;
  enrolled_at: string;
  last_seen_at: string | null;
  last_inventory_at: string | null;
  inventory_requested: boolean;
  heartbeat_interval_s: number;
  inventory_interval_s: number | null;
}

export interface EnrollmentToken {
  id: string;
  tenant_id: string;
  label: string | null;
  token_prefix: string;
  created_at: string;
  created_by: string | null;
  expires_at: string | null;
  max_uses: number | null;
  use_count: number;
  revoked_at: string | null;
}

export interface InstalledSoftware {
  name: string;
  version: string | null;
  publisher: string | null;
  architecture: string | null;
  scope: string | null;
  user_name: string | null;
  install_date: string | null;
  install_location: string | null;
}

export interface Hotfix {
  hotfix_id: string;
  description: string | null;
  installed_on: string | null;
}

export interface NetworkAdapter {
  name?: string;
  description?: string;
  macAddress?: string;
  ipAddresses?: string[];
  gateways?: string[];
  dnsServers?: string[];
}

export interface Disk {
  name?: string;
  fileSystem?: string;
  totalBytes?: number;
  freeBytes?: number;
}

export type ScanStatus = "matched" | "mapped_no_cves" | "not_mapped" | "skipped" | "not_checked";

export interface AssetVuln {
  software_name: string;
  version: string;
  vendor: string | null;
  product: string | null;
  source: string;
  cve_match: string | null;
  severity: string | null;
  cert_in: string | null;
  severity_cert_in: string | null;
  description: string | null;
  cvss_score: number | null;
  last_modified: string | null;
  published: string | null;
  reference_url: string | null;
  low_confidence: boolean;
  scanned_at: string;
}

export interface SoftwareScan {
  software_name: string;
  version: string;
  publisher: string | null;
  status: ScanStatus;
  mapped_to: string | null;
  reason: string | null;
  cve_count: number;
  scanned_at: string;
}

export interface AssetDetail {
  agent: Agent;
  tenant_name: string;
  snapshot_collected_at: string | null;
  snapshot_received_at: string | null;
  snapshot: {
    networkAdapters?: NetworkAdapter[];
    disks?: Disk[];
    collectionErrors?: unknown;
    [key: string]: unknown;
  } | null;
}

const AGENT_COLUMNS =
  "id,tenant_id,machine_id,hostname,status,agent_version,os_name,os_build,os_display_version,os_edition," +
  "os_architecture,os_install_date,last_boot_time,manufacturer,model,serial_number,bios_version,cpu,cpu_cores," +
  "logical_processors,total_memory_bytes,domain,part_of_domain,logged_on_user,time_zone,last_ip,ip_primary," +
  "collection_errors,enrolled_at,last_seen_at,last_inventory_at,inventory_requested,heartbeat_interval_s,inventory_interval_s," +
  "update_target_version,auto_update,update_status,update_message,update_status_at";

/** Numeric compare of dotted versions: <0 if a<b, 0 equal, >0 if a>b. */
export const compareVersions = (a?: string | null, b?: string | null): number => {
  const pa = (a || "0").split(".").map((x) => parseInt(x, 10) || 0);
  const pb = (b || "0").split(".").map((x) => parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d !== 0) return d;
  }
  return 0;
};
export type AgentPlatform = "windows" | "macos" | "linux";
/** Platform of an agent, from the OS it reports (Mac agents report "macOS <name>"). */
export const agentPlatform = (osName?: string | null): AgentPlatform => {
  const s = (osName || "").trim();
  if (/^mac ?os/i.test(s)) return "macos";
  if (/(linux|ubuntu|debian|red ?hat|rhel|rocky|alma|centos|fedora|suse|amazon)/i.test(s)) return "linux";
  return "windows";
};
export const platformLabel = (p: AgentPlatform) => (p === "macos" ? "macOS" : p === "linux" ? "Linux" : "Windows");
/** One-line Linux install command; the token is an argument, so it never appears in a URL or access log. */
export const linuxInstallCommand = (token: string) =>
  `curl -fsSL "${AGENT_SERVER_URL}/api/agent/v1/install-linux" | sudo bash -s -- ${token}`;
export const LINUX_UNINSTALL_LOCAL = "sudo /opt/vulnerix/agent/uninstall.sh";
export const linuxUninstallCommand = () => `curl -fsSL "${AGENT_SERVER_URL}/api/agent/v1/install-linux" | sudo bash -s uninstall`;
/** Self-update was added in Windows agent 1.0.2 (older ones must be reinstalled once); every Mac agent has it. */
export const SELF_UPDATE_MIN_VERSION = "1.0.2";
export const SELF_UPDATE_MIN: Record<AgentPlatform, string> = { windows: SELF_UPDATE_MIN_VERSION, macos: "1.0.0", linux: "1.0.0" };
export const canSelfUpdate = (v?: string | null, platform: AgentPlatform = "windows") =>
  compareVersions(v, SELF_UPDATE_MIN[platform]) >= 0;

const TOKEN_COLUMNS =
  "id,tenant_id,label,token_prefix,created_at,created_by,expires_at,max_uses,use_count,revoked_at";

// PostgREST caps every response at max-rows (1000 on this server), so per-agent lists are read in pages.
// Callers pass a factory returning a query ordered by a unique key (ending in id) so pages never overlap.
const PAGE = 1000;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function fetchAll<T>(build: () => any): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const rows = unwrap<T[]>(await build().range(from, from + PAGE - 1));
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}
const unwrap = <T,>(res: { data: T | null; error: { message: string } | null }): T => {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
};

export const isAgentOnline = (a: Pick<Agent, "status" | "last_seen_at" | "heartbeat_interval_s">): boolean => {
  if (a.status !== "active" || !a.last_seen_at) return false;
  return Date.now() - new Date(a.last_seen_at).getTime() <= 2 * (a.heartbeat_interval_s || 300) * 1000;
};

export const assetsApi = {
  async listTenants(): Promise<Tenant[]> {
    return unwrap(await db.from("tenants").select("id,name,created_at").order("name"));
  },
  async listAgents(): Promise<Agent[]> {
    return unwrap(
      await db.from("agents").select(AGENT_COLUMNS).neq("status", "moved").order("last_seen_at", { ascending: false, nullsFirst: false }),
    );
  },
  async softwareCounts(): Promise<Record<string, number>> {
    const rows = unwrap<{ agent_id: string; software_count: number }[]>(await db.rpc("asset_counts"));
    const out: Record<string, number> = {};
    for (const r of rows) out[r.agent_id] = Number(r.software_count);
    return out;
  },
  async listHotfixes(agentId: string): Promise<Hotfix[]> {
    return fetchAll(() =>
      db.from("hotfixes").select("hotfix_id,description,installed_on").eq("agent_id", agentId).order("hotfix_id").order("id"),
    );
  },
  async listSoftware(agentId: string): Promise<InstalledSoftware[]> {
    return fetchAll(() =>
      db
        .from("installed_software")
        .select("name,version,publisher,architecture,scope,user_name,install_date,install_location")
        .eq("agent_id", agentId)
        .order("name")
        .order("id"),
    );
  },
  async listVulns(agentId: string): Promise<AssetVuln[]> {
    return fetchAll(() =>
      db
        .from("asset_vuln_results")
        .select("software_name,version,vendor,product,source,cve_match,severity,cert_in,severity_cert_in,description,cvss_score,last_modified,published,reference_url,low_confidence,scanned_at")
        .eq("agent_id", agentId)
        .order("cvss_score", { ascending: false, nullsFirst: false })
        .order("id"),
    );
  },
  async listScan(agentId: string): Promise<SoftwareScan[]> {
    return fetchAll(() =>
      db
        .from("asset_software_scan")
        .select("software_name,version,publisher,status,mapped_to,reason,cve_count,scanned_at")
        .eq("agent_id", agentId)
        .order("software_name")
        .order("id"),
    );
  },
  /** Vulnerability (CVE row) count per agent, summed from the per-software scan status. */
  async vulnCounts(): Promise<Record<string, number>> {
    const rows = unwrap<{ agent_id: string; vuln_count: number }[]>(await db.rpc("asset_counts"));
    const out: Record<string, number> = {};
    for (const r of rows) if (Number(r.vuln_count) > 0) out[r.agent_id] = Number(r.vuln_count);
    return out;
  },
  /** Latest released agent version (null if no release is registered). */
  async latestAgentVersion(platform: AgentPlatform = "windows"): Promise<string | null> {
    const { data, error } = await db.rpc("agent_latest_version", { p_platform: platform });
    return error ? null : (data as string | null);
  },

  async rescan(agentId: string): Promise<{ vulnerabilities: number; software: number }> {
    const { data, error } = await db.functions.invoke("asset-cve-match", { body: { agentId } });
    if (error) throw new Error(error.message || "Re-scan failed");
    if (data?.error) throw new Error(data.error);
    return data;
  },
  async listTokens(tenantId?: string): Promise<EnrollmentToken[]> {
    let q = db.from("enrollment_tokens").select(TOKEN_COLUMNS).order("created_at", { ascending: false });
    if (tenantId) q = q.eq("tenant_id", tenantId);
    return unwrap(await q);
  },
  async createClient(name: string): Promise<{ id: string; name: string }> {
    return unwrap(await db.rpc("create_client", { p_name: name }));
  },
  async createToken(p: {
    tenantId: string;
    label: string | null;
    expiresAt: string | null;
    maxUses: number | null;
  }): Promise<{ id: string; token: string; token_prefix: string }> {
    return unwrap(
      await db.rpc("create_enrollment_token", {
        p_tenant_id: p.tenantId,
        p_label: p.label,
        p_expires_at: p.expiresAt,
        p_max_uses: p.maxUses,
      }),
    );
  },
  async revokeToken(id: string): Promise<void> {
    unwrap(await db.rpc("revoke_enrollment_token", { p_id: id }));
  },
  async requestInventory(agentId: string): Promise<void> {
    unwrap(await db.rpc("request_inventory", { p_agent_id: agentId }));
  },
  /** Permanently deletes a retired/moved agent and all its data, so the PC can register fresh. */
  async deleteAgent(agentId: string): Promise<void> {
    unwrap(await db.rpc("delete_agent", { p_agent_id: agentId }));
  },
  async listAgentLogs(limit = 500): Promise<AgentLog[]> {
    return unwrap<AgentLog[]>(await db.rpc("list_agent_logs", { p_limit: limit })) ?? [];
  },
  async retireAgent(agentId: string): Promise<void> {
    unwrap(await db.rpc("retire_agent", { p_agent_id: agentId }));
  },
  async getAssetDetail(agentId: string): Promise<AssetDetail> {
    return unwrap(await db.rpc("get_asset_detail", { p_agent_id: agentId }));
  },
  /** Signed URL (60 s) for the shared MSI, or null if it is not uploaded / not accessible. */
  /** Published agent releases with notes, newest first (for "What's new"). */
  async releaseNotes(): Promise<{ version: string; platform?: AgentPlatform; notes: string | null; created_at: string; size_bytes: number | null }[]> {
    const { data, error } = await db.rpc("agent_release_notes");
    return error ? [] : (data || []);
  },
  /** token id -> PCs that enrolled with it (newest first). */
  async tokenUsage(tenantId: string): Promise<Record<string, { hostname: string | null; at: string }[]>> {
    const { data, error } = await db.rpc("enrollment_token_usage", { p_tenant_id: tenantId });
    return error ? {} : (data || {});
  },
  async getMsiUrl(): Promise<string | null> {
    const { data, error } = await supabase.storage.from(MSI_BUCKET).createSignedUrl(MSI_OBJECT, 60, {
      download: MSI_OBJECT,
    });
    if (error || !data?.signedUrl) return null;
    return data.signedUrl;
  },
};

const safeName = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "client";

export const msiexecCommand = (token: string, msiPath = "%~dp0VulnerixAgent.msi") =>
  `msiexec /i "${msiPath}" ENROLL_TOKEN=${token} SERVER_URL=${AGENT_SERVER_URL} ALLOW_INSECURE_HTTP=1 /qn /l*v "%TEMP%\\vulnerix-install.log"`;

export const installCmdFileName = (clientName: string) => `install-${safeName(clientName)}.cmd`;

/**
 * install.cmd for the zip. Always a clean install: removes any previous Vulnerix agent and its
 * identity file first (so a retired/deleted/re-used PC registers fresh), installs, checks the
 * service, waits up to ~2 min for "Enrolled with", writes vulnerix-install-result.txt and
 * vulnerix-install.log next to itself, and reports the result to Vulnerix (Admin > Agent & install logs).
 */
export const buildInstallCmd = (token: string) => {
  const ps = (body: string) => `powershell -NoProfile -ExecutionPolicy Bypass -Command "${body}"`;
  const events =
    "$e=Get-WinEvent -FilterHashtable @{LogName='Application';ProviderName='VulnerixAgent';StartTime=(Get-Date).AddMinutes(-15)} -ErrorAction SilentlyContinue";
  const fail = (msg: string, step: string, code: string) => [
    `  echo FAILED: ${msg}`,
    `  >> "%RES%" echo FAILED: ${msg}`,
    `  call :send FAILED "${step}"`,
    `  pause & exit /b ${code}`,
  ];
  return [
    "@echo off",
    "setlocal EnableDelayedExpansion",
    'set "DIR=%~dp0"',
    'set "RES=%DIR%vulnerix-install-result.txt"',
    'set "LOG=%DIR%vulnerix-install.log"',
    `set "URL=${AGENT_SERVER_URL}"`,
    `set "TOKEN=${token}"`,
    "set RC=",
    '> "%RES%" echo Vulnerix agent install - %DATE% %TIME% - %COMPUTERNAME% - user %USERNAME%',
    "net session >nul 2>&1",
    "if errorlevel 1 (",
    ...fail("not running as Administrator. Right-click install.cmd and choose Run as administrator.", "admin check", "1"),
    ")",
    'if not exist "%DIR%VulnerixAgent.msi" (',
    ...fail("VulnerixAgent.msi not found in !DIR!. Extract the whole zip first.", "msi missing", "1"),
    ")",
    "echo [1/4] Removing any previous Vulnerix agent...",
    ps(
      "$k='HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'; " +
        "Get-ItemProperty $k -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -eq 'Vulnerix Agent' } | " +
        "ForEach-Object { Start-Process msiexec.exe -ArgumentList ('/x ' + $_.PSChildName + ' /qn') -Wait }; " +
        "Remove-Item -LiteralPath 'C:\\ProgramData\\Vulnerix\\Agent\\state.json' -Force -ErrorAction SilentlyContinue",
    ),
    '>> "%RES%" echo OK: previous agent (if any) removed, old identity cleared',
    "echo [2/4] Installing Vulnerix agent...",
    'start "" /wait msiexec /i "%DIR%VulnerixAgent.msi" ENROLL_TOKEN=%TOKEN% SERVER_URL=%URL% ALLOW_INSECURE_HTTP=1 /qn /l*v "%LOG%"',
    "set RC=!errorlevel!",
    // Windows Installer keeps the log open for a few seconds after msiexec returns, so wait until it can be
    // read (up to 60 s). Then judge success from the log and mask the enrollment token msiexec wrote into it.
    // Exit 0 = log says success, 1 = log says failure, 2 = log could not be read.
    ps(
      "$p='%LOG%'; $t=$null; for ($i=0; $i -lt 60 -and $t -eq $null; $i++) { " +
        "try { $t=[IO.File]::ReadAllText($p) } catch { Start-Sleep -Seconds 1 } }; " +
        "if ($t -eq $null) { exit 2 }; " +
        "try { [IO.File]::WriteAllText($p, ($t -replace 'vx_enr_[A-Za-z0-9_-]+','vx_enr_***'), [Text.Encoding]::Unicode) } catch { }; " +
        "if ($t -match 'success or error status: 0') { exit 0 } else { exit 1 }",
    ) + " 2>nul",
    'if "!errorlevel!"=="0" set RC=0',
    'if not "%RC%"=="0" if not "%RC%"=="3010" (',
    ...fail("msiexec exit code !RC!. See !LOG!", "msiexec", "%RC%"),
    ")",
    '>> "%RES%" echo OK: installed (msiexec exit code %RC%)',
    "echo [3/4] Checking the VulnerixAgent service...",
    'sc query VulnerixAgent | find "RUNNING" >nul',
    "if errorlevel 1 (",
    ...fail("VulnerixAgent service is not running.", "service", "2"),
    ")",
    '>> "%RES%" echo OK: VulnerixAgent service is running',
    "echo [4/4] Waiting for the agent to register with Vulnerix (up to 2 minutes)...",
    "set ENR=1",
    "for /L %%i in (1,1,12) do (",
    '  if not "!ENR!"=="0" (',
    "    timeout /t 10 /nobreak >nul",
    `    ${ps(`${events}; if($e.Message -match 'Enrolled with'){exit 0}; if($e.Message -match 'rejected|not enrolled|No portal URL|must use https'){exit 2}; exit 1`)}`,
    "    set ENR=!errorlevel!",
    '    if "!ENR!"=="2" goto :report',
    "  )",
    ")",
    ":report",
    `${ps(`${events}; $e | Select-Object -First 10 | ForEach-Object { $_.TimeCreated.ToString('s') + ' ' + $_.LevelDisplayName + ': ' + ($_.Message -split [Environment]::NewLine)[0] }`)} >> "%RES%"`,
    'if "%ENR%"=="0" (',
    "  echo SUCCESS: agent installed and registered. It will appear under Assets in Vulnerix.",
    '  >> "%RES%" echo SUCCESS: agent installed and registered with Vulnerix.',
    '  call :send SUCCESS "registered"',
    ') else if "%ENR%"=="2" (',
    "  echo FAILED: Vulnerix rejected the agent - token invalid, expired or revoked?",
    '  >> "%RES%" echo FAILED: Vulnerix rejected the agent. See the agent events above.',
    '  call :send FAILED "registration rejected"',
    ") else (",
    "  echo NOT CONFIRMED: installed, but registration was not seen within 2 minutes. Check network access to the Vulnerix server.",
    '  >> "%RES%" echo NOT CONFIRMED: registration not seen within 2 minutes.',
    '  call :send NOT_CONFIRMED "registration timeout"',
    ")",
    "echo Result: %RES%",
    "pause",
    "exit /b 0",
    "",
    ":send",
    ps(
      "try { $b=@{hostname=$env:COMPUTERNAME; user=$env:USERNAME; result='%~1'; step='%~2'; msiexecCode='%RC%'; " +
        "os=(Get-CimInstance Win32_OperatingSystem).Caption; details=(Get-Content -Raw -LiteralPath '%RES%' -ErrorAction SilentlyContinue)} | ConvertTo-Json -Compress; " +
        "Invoke-RestMethod -Method Post -Uri '%URL%/api/agent/v1/install-report' -Headers @{Authorization='Bearer %TOKEN%'} -ContentType 'application/json' -Body $b -TimeoutSec 15 | Out-Null } catch {}",
    ),
    "exit /b 0",
    "",
  ].join("\r\n");
};
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = (b: Uint8Array) => {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

/** Minimal "stored" (no compression) zip writer; the MSI is already compressed. */
export const buildZip = (files: { name: string; data: Uint8Array; mode?: number }[]): Blob => {
  const d = new Date();
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  const parts: BlobPart[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const name = new TextEncoder().encode(f.name);
    const crc = crc32(f.data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0, true); h.setUint16(8, 0, true);
    h.setUint16(10, time, true); h.setUint16(12, date, true); h.setUint32(14, crc, true);
    h.setUint32(18, f.data.length, true); h.setUint32(22, f.data.length, true);
    h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
    parts.push(h.buffer, name, f.data);
    const c = new DataView(new ArrayBuffer(46));
    // with a Unix mode ("made by" Unix), macOS keeps it on extraction, e.g. 0o755 for the agent binary
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, f.mode ? 0x0314 : 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0, true);
    c.setUint16(10, 0, true); c.setUint16(12, time, true); c.setUint16(14, date, true); c.setUint32(16, crc, true);
    c.setUint32(20, f.data.length, true); c.setUint32(24, f.data.length, true); c.setUint16(28, name.length, true);
    c.setUint16(30, 0, true); c.setUint16(32, 0, true); c.setUint16(34, 0, true); c.setUint16(36, 0, true);
    c.setUint32(38, f.mode ? ((0o100000 | f.mode) << 16) >>> 0 : 0, true); c.setUint32(42, offset, true);
    const entry = new Uint8Array(46 + name.length);
    entry.set(new Uint8Array(c.buffer), 0); entry.set(name, 46);
    central.push(entry);
    offset += 30 + name.length + f.data.length;
  }
  const cdSize = central.reduce((s, e) => s + e.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
  end.setUint32(12, cdSize, true); end.setUint32(16, offset, true);
  return new Blob([...parts, ...central, end.buffer], { type: "application/zip" });
};

export const installZipFileName = (clientName: string) => `Vulnerix-Agent-${safeName(clientName)}.zip`;

/** Downloads the MSI from storage and saves Vulnerix-Agent-<client>.zip (install.cmd + MSI). */
export const downloadInstallZip = async (token: string, clientName: string): Promise<void> => {
  const url = await assetsApi.getMsiUrl();
  if (!url) throw new Error("MSI not uploaded yet");
  const res = await fetch(url);
  if (!res.ok) throw new Error(`MSI download failed (${res.status})`);
  const msi = new Uint8Array(await res.arrayBuffer());
  const cmd = new TextEncoder().encode(buildInstallCmd(token));
  const blob = buildZip([
    { name: "install.cmd", data: cmd },
    { name: "VulnerixAgent.msi", data: msi },
  ]);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = installZipFileName(clientName);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
};

export interface AgentReleaseInfo {
  version: string;
  sha256: string;
  signature: string | null;
  size_bytes: number | null;
  storage_path: string;
}
/** Newest published release of a platform (null if none). */
export const latestRelease = async (platform: AgentPlatform): Promise<AgentReleaseInfo | null> => {
  const { data, error } = await db.rpc("agent_latest_release", { p_platform: platform });
  return error ? null : ((data as AgentReleaseInfo | null) ?? null);
};

export const macZipBaseName = (clientName: string, version: string) => `Vulnerix-Agent-${safeName(clientName)}-macOS-${version}`;
export const macZipFileName = (clientName: string, version: string) => `${macZipBaseName(clientName, version)}.zip`;

/**
 * Builds Vulnerix-Agent-<client>-macOS-<version>.zip: the signed agent binary plus install.sh, jamf-install.sh,
 * uninstall.sh and README.txt (templates published with the release), filled in with this token, the server URL,
 * the version and the release checksum + signature that install.sh verifies before installing.
 */
export const downloadMacInstallZip = async (token: string, clientName: string, rel: AgentReleaseInfo): Promise<void> => {
  const dir = rel.storage_path.replace(/[^/]+$/, "");
  const get = async (name: string) => {
    const { data, error } = await supabase.storage.from(MSI_BUCKET).download(dir + name);
    if (error || !data) throw new Error(`${name} download failed${error?.message ? ` (${error.message})` : ""}`);
    return new Uint8Array(await data.arrayBuffer());
  };
  const names = ["install.sh", "jamf-install.sh", "uninstall.sh", "README.txt"];
  const [bin, ...texts] = await Promise.all([get(rel.storage_path.slice(dir.length)), ...names.map(get)]);
  const fill = (b: Uint8Array) =>
    new TextEncoder().encode(
      new TextDecoder().decode(b)
        .split("__VX_TOKEN__").join(token)
        .split("__VX_URL__").join(AGENT_SERVER_URL)
        .split("__VX_VERSION__").join(rel.version)
        .split("__VX_SHA256__").join(rel.sha256)
        .split("__VX_SIGNATURE__").join(rel.signature || "")
        .split("__VX_CLIENT__").join(clientName.replace(/[\r\n"`$\\]/g, " ")),
    );
  const folder = macZipBaseName(clientName, rel.version) + "/";
  const blob = buildZip([
    { name: folder + "install.sh", data: fill(texts[0]), mode: 0o755 },
    { name: folder + "VulnerixAgent", data: bin, mode: 0o755 },
    { name: folder + "jamf-install.sh", data: fill(texts[1]), mode: 0o755 },
    { name: folder + "uninstall.sh", data: fill(texts[2]), mode: 0o755 },
    { name: folder + "README.txt", data: fill(texts[3]), mode: 0o644 },
  ]);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = macZipFileName(clientName, rel.version);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
};

export const downloadTextFile = (fileName: string, text: string) => {
  const url = URL.createObjectURL(new Blob([text], { type: "text/plain" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
};

export const formatBytes = (n?: number | null): string => {
  if (n === null || n === undefined) return "-";
  const u = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${u[i]}`;
};

/** Copy text. navigator.clipboard only works on https or localhost; the portal also runs on plain http,
 *  so fall back to a hidden textarea + execCommand("copy"), which browsers still allow there. */
export const copyText = async (text: string): Promise<void> => {
  if (window.isSecureContext && navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(text); return; } catch { /* fall back below */ }
  }
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.top = "-1000px";
  // inside an open dialog the focus trap blocks selection outside it, so put the textarea next to the
  // clicked button (still inside the dialog) and focus it before selecting
  const host = (document.activeElement && document.activeElement !== document.body ? document.activeElement.parentElement : null) || document.body;
  host.appendChild(ta);
  ta.focus();
  ta.select();
  ta.setSelectionRange(0, text.length);
  const ok = document.execCommand("copy");
  ta.remove();
  if (!ok) throw new Error("copy not allowed");
};