import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

// Vulnerix agent API: enroll / heartbeat / inventory (see API-SPEC.md).
// Called by the Windows agent with no apikey header; auth is the enrollment token or agent secret.

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SERVICE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const MAX_BODY_BYTES = 25 * 1024 * 1024;
const ENROLL_RATE_LIMIT_PER_MIN = 30;
// Agent platforms offered by this release (set by the release build).
const AGENT_PLATFORMS = "windows,mac,linux".split(",");
const osPlatform = (os: string) => /windows/i.test(os) ? "windows" : /mac|darwin/i.test(os) ? "mac" : "linux";

const supabase = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(s: string): Promise<string> {
  return toHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
}

function b64url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function randomBytes(n: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(n));
}

// Constant-time comparison of two strings of (normally) equal length.
function safeEqual(a: string, b: string): boolean {
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function bearer(req: Request): string | null {
  const h = req.headers.get("authorization") || "";
  const m = /^Bearer\s+(\S+)$/i.exec(h);
  return m ? m[1] : null;
}

function clientIp(req: Request): string {
  const xff = req.headers.get("x-forwarded-for");
  if (xff) {
    const first = xff.split(",")[0].trim();
    if (first) return first.slice(0, 64);
  }
  return (req.headers.get("x-real-ip") || "unknown").trim().slice(0, 64);
}

// Postgres text/jsonb reject NUL (\u0000) and lone UTF-16 surrogates; Windows registry values
// sometimes contain them (e.g. a trailing NUL in DisplayName). Clean every string recursively.
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
function clean(v: any): any {
  if (typeof v === "string") return v.replace(/\u0000/g, "").replace(LONE_SURROGATE, "\uFFFD");
  if (Array.isArray(v)) return v.map(clean);
  if (v && typeof v === "object") {
    const o: Record<string, any> = {};
    for (const [k, val] of Object.entries(v)) o[clean(k)] = clean(val);
    return o;
  }
  return v;
}
async function readJson(req: Request): Promise<{ ok: true; body: any } | { ok: false; res: Response }> {
  const declared = Number(req.headers.get("content-length") || "0");
  if (declared > MAX_BODY_BYTES) return { ok: false, res: json(413, { error: "Request body too large" }) };
  let text: string;
  try {
    text = await req.text();
  } catch {
    return { ok: false, res: json(400, { error: "Could not read request body" }) };
  }
  if (text.length > MAX_BODY_BYTES) return { ok: false, res: json(413, { error: "Request body too large" }) };
  try {
    const body = clean(JSON.parse(text));
    if (body === null || typeof body !== "object" || Array.isArray(body)) {
      return { ok: false, res: json(400, { error: "JSON object expected" }) };
    }
    return { ok: true, body };
  } catch {
    return { ok: false, res: json(400, { error: "Invalid JSON" }) };
  }
}

function str(v: unknown, max: number): string | null {
  return typeof v === "string" ? v.slice(0, max) : null;
}

// â”€â”€ agent / install log (audit_log, shown in Admin > Agent & install logs) â”€â”€â”€â”€â”€â”€
async function logEvent(
  tenantId: string | null, actor: string, action: string, targetId: string | null, details: Record<string, unknown>,
): Promise<void> {
  try {
    const { error } = await supabase.from("audit_log").insert({
      tenant_id: tenantId, actor: actor.slice(0, 200), action, target_id: targetId, details,
    });
    if (error) console.error("audit log insert error", error.message);
  } catch (e) {
    console.error("audit log error", e instanceof Error ? e.message : String(e));
  }
}
async function tenantForToken(token: string | null): Promise<{ tenant_id: string; prefix: string } | null> {
  if (!token) return null;
  const { data } = await supabase.from("enrollment_tokens").select("tenant_id")
    .eq("token_hash", await sha256Hex(token)).maybeSingle();
  return data ? { tenant_id: data.tenant_id, prefix: token.slice(0, 10) } : null;
}
async function tenantForAgent(agentId: string): Promise<{ tenant_id: string; hostname: string | null } | null> {
  if (!agentId) return null;
  const { data } = await supabase.from("agents").select("tenant_id, hostname").eq("id", agentId).maybeSingle();
  return data ?? null;
}
const AGENT_ERR = { 401: "rejected (unknown agent or wrong secret)", 410: "rejected (agent retired)" } as Record<number, string>;
async function logAuthFailure(req: Request, endpoint: string, status: number): Promise<void> {
  const agentId = (req.headers.get("x-agent-id") || "").trim().slice(0, 64);
  const t = await tenantForAgent(agentId);
  await logEvent(t?.tenant_id ?? null, `agent ${t?.hostname ?? agentId ?? "?"}`, `${endpoint}.rejected`, agentId || null, {
    status, reason: AGENT_ERR[status] ?? `HTTP ${status}`, ip: clientIp(req),
  });
}

// â”€â”€ install report (sent by install.cmd at the end of every install) â”€â”€â”€â”€â”€â”€â”€â”€â”€
async function handleInstallReport(req: Request): Promise<Response> {
  const ip = clientIp(req);
  const { data: allowed } = await supabase.rpc("agent_rate_limit_hit", { p_ip: ip, p_limit: ENROLL_RATE_LIMIT_PER_MIN });
  if (allowed === false) return json(429, { error: "Too many requests, retry later" });
  const token = bearer(req);
  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.res;
  const b = parsed.body;
  const t = await tenantForToken(token);
  const result = (str(b.result, 40) || "UNKNOWN").toUpperCase();
  await logEvent(t?.tenant_id ?? null, `install ${str(b.hostname, 100) ?? "?"}`, `install.${result.toLowerCase().replace(/[^a-z]+/g, "_")}`, null, {
    ip, hostname: str(b.hostname, 100), user: str(b.user, 100), result, step: str(b.step, 100),
    msiexecCode: str(String(b.msiexecCode ?? ""), 20), os: str(b.os, 200),
    tokenPrefix: token ? token.slice(0, 10) : null, tokenKnown: !!t, details: str(b.details, 6000),
  });
  return json(202, { received: true });
}

// â”€â”€ enroll â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
async function handleEnroll(req: Request): Promise<Response> {
  const res = await handleEnrollInner(req);
  if (res.status !== 201) {
    const token = bearer(req);
    const t = await tenantForToken(token);
    let reason = "error";
    try { reason = (await res.clone().json())?.error ?? reason; } catch { /* ignore */ }
    await logEvent(t?.tenant_id ?? null, `ip ${clientIp(req)}`, "enroll.failed", null, {
      status: res.status, reason, ip: clientIp(req), tokenPrefix: token ? token.slice(0, 10) : null, tokenKnown: !!t,
    });
  }
  return res;
}
async function handleEnrollInner(req: Request): Promise<Response> {
  const ip = clientIp(req);
  const { data: allowed, error: rlErr } = await supabase.rpc("agent_rate_limit_hit", {
    p_ip: ip,
    p_limit: ENROLL_RATE_LIMIT_PER_MIN,
  });
  if (rlErr) {
    console.error("rate limit error", rlErr.message);
    return json(500, { error: "Internal error" });
  }
  if (allowed === false) return json(429, { error: "Too many requests, retry later" });

  const token = bearer(req);
  if (!token || !token.startsWith("vx_enr_")) return json(401, { error: "Invalid enrollment token" });

  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.res;
  const b = parsed.body;
  const machineId = str(b.machineId, 128)?.trim();
  if (!machineId) return json(400, { error: "machineId is required" });

  const agentId = "agt_" + toHex(randomBytes(6).buffer);
  const agentSecret = "vx_agt_" + b64url(randomBytes(32));

  if (!AGENT_PLATFORMS.includes(osPlatform(String(b.osName ?? "")))) return json(403, { error: "platform_not_allowed" });

  const { data, error } = await supabase.rpc("enroll_agent", {
    p_token_hash: await sha256Hex(token),
    p_machine_id: machineId,
    p_hostname: str(b.hostname, 255),
    p_os_name: str(b.osName, 255),
    p_os_version: str(b.osVersion, 64),
    p_agent_version: str(b.agentVersion, 64),
    p_ip: ip,
    p_new_agent_id: agentId,
    p_secret_hash: await sha256Hex(agentSecret),
  });
  if (error) {
    console.error("enroll error", error.message);
    return json(500, { error: "Internal error" });
  }
  if (!data?.ok) {
    if (data?.error === "bad_request") return json(400, { error: "Invalid request" });
    if (data?.error === "plan_limit") return json(403, { error: "Asset limit of this client's plan is reached. Upgrade the plan to add more PCs." });
    return json(401, { error: "Invalid enrollment token" });
  }
  return json(201, {
    agentId: data.agent_id,
    agentSecret,
    heartbeatIntervalSeconds: data.heartbeat_interval_s,
    inventoryIntervalSeconds: data.inventory_interval_s,
  });
}

// â”€â”€ agent auth (heartbeat / inventory) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
type AgentRow = {
  id: string;
  tenant_id: string;
  secret_hash: string;
  status: string;
  inventory_requested: boolean;
  heartbeat_interval_s: number;
  inventory_interval_s: number;
};

async function authenticateAgent(req: Request): Promise<{ agent: AgentRow } | { res: Response }> {
  const agentId = (req.headers.get("x-agent-id") || "").trim().slice(0, 64);
  const secret = bearer(req);
  if (!agentId || !secret) return { res: json(401, { error: "Unauthorized" }) };

  const { data, error } = await supabase
    .from("agents")
    .select("id, tenant_id, secret_hash, status, inventory_requested, heartbeat_interval_s, inventory_interval_s")
    .eq("id", agentId)
    .maybeSingle();
  if (error) {
    console.error("agent lookup error", error.message);
    return { res: json(500, { error: "Internal error" }) };
  }
  const presented = await sha256Hex(secret);
  const stored = data?.secret_hash || "0".repeat(64);
  const match = safeEqual(presented, stored);
  if (!data || !match) return { res: json(401, { error: "Unauthorized" }) };
  if (data.status === "retired") return { res: json(410, { error: "Agent retired" }) };
  if (data.status !== "active") return { res: json(401, { error: "Unauthorized" }) };
  return { agent: data as AgentRow };
}

// â”€â”€ heartbeat â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
async function handleHeartbeat(req: Request): Promise<Response> {
  const auth = await authenticateAgent(req);
  if ("res" in auth) {
    if (auth.res.status === 401 || auth.res.status === 410) await logAuthFailure(req, "heartbeat", auth.res.status);
    return auth.res;
  }
  const agent = auth.agent;

  const parsed = await readJson(req);
  const b = parsed.ok ? parsed.body : {};

  const update: Record<string, unknown> = { last_seen_at: new Date().toISOString(), last_ip: clientIp(req) };
  const v = str(b.agentVersion, 64);
  if (v) update.agent_version = v;
  const { error } = await supabase.from("agents").update(update).eq("id", agent.id).eq("tenant_id", agent.tenant_id);
  if (error) {
    console.error("heartbeat update error", error.message);
    return json(500, { error: "Internal error" });
  }
  // self-update offer (agents before 1.0.2 ignore the extra field)
  let offer: unknown = undefined;
  if (v) {
    const arch = str(b.arch, 16);
    const { data: o, error: oErr } = arch
      ? await supabase.rpc("agent_update_offer_arch", { p_agent_id: agent.id, p_reported_version: v, p_arch: arch })
      : await supabase.rpc("agent_update_offer", { p_agent_id: agent.id, p_reported_version: v });
    if (oErr) console.error("update offer error", oErr.message);
    else if (o) offer = o;
  }
  return json(200, {
    inventoryRequested: agent.inventory_requested === true,
    heartbeatIntervalSeconds: agent.heartbeat_interval_s,
    inventoryIntervalSeconds: agent.inventory_interval_s,
    ...(offer ? { update: offer } : {}),
  });
}

// ── agent self-update: download the offered MSI / report progress ───────────────────────
async function handleUpdateDownload(req: Request): Promise<Response> {
  const auth = await authenticateAgent(req);
  if ("res" in auth) return auth.res;
  const agent = auth.agent;
  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.res;
  const version = str(parsed.body.version, 32);
  const { data: row } = await supabase.from("agents").select("agent_version").eq("id", agent.id).maybeSingle();
  const arch = str(parsed.body.arch, 16);
  const { data: path, error } = arch
    ? await supabase.rpc("agent_update_path_arch", { p_agent_id: agent.id, p_reported_version: row?.agent_version ?? "0", p_version: version, p_arch: arch })
    : await supabase.rpc("agent_update_path", { p_agent_id: agent.id, p_reported_version: row?.agent_version ?? "0", p_version: version });
  if (error || !path) return json(404, { error: "No update offered" });
  const { data: blob, error: dlErr } = await supabase.storage.from("agent-installers").download(path);
  if (dlErr || !blob) {
    console.error("update download error", dlErr?.message);
    return json(500, { error: "Internal error" });
  }
  return new Response(blob.stream(), {
    status: 200,
    headers: { "Content-Type": "application/octet-stream", "Content-Length": String(blob.size) },
  });
}

async function handleUpdateReport(req: Request): Promise<Response> {
  const auth = await authenticateAgent(req);
  if ("res" in auth) return auth.res;
  const agent = auth.agent;
  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.res;
  const b = parsed.body;
  const status = str(b.status, 20);
  if (!status || !["downloading", "installing", "failed"].includes(status)) return json(400, { error: "Invalid status" });
  await supabase.rpc("agent_update_report", {
    p_agent_id: agent.id, p_version: str(b.version, 32), p_status: status, p_message: str(b.message, 400),
  });
  const host = (await tenantForAgent(agent.id))?.hostname ?? agent.id;
  await logEvent(agent.tenant_id, `agent ${host}`, `update.${status}`, agent.id, {
    version: str(b.version, 32), message: str(b.message, 400), ip: clientIp(req),
  });
  return json(202, { received: true });
}

// Fire-and-forget: ask asset-cve-match to scan this agent's software. Never affects the agent's response.
function triggerAssetScan(agentId: string): void {
  try {
    const p = fetch(`${SUPABASE_URL}/functions/v1/asset-cve-match`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${SERVICE_KEY}`, apikey: SERVICE_KEY },
      body: JSON.stringify({ agentId }),
      signal: AbortSignal.timeout(65_000),
    })
      .then(async (r) => {
        await r.text();
        if (!r.ok) {
          console.error("asset scan trigger status", r.status);
          const t = await tenantForAgent(agentId);
          if (t) await logEvent(t.tenant_id, `agent ${t.hostname ?? agentId}`, "scan.failed", agentId, { status: r.status });
        }
      })
      .catch((e) => console.error("asset scan trigger failed", e instanceof Error ? e.message : String(e)));
    // keep the worker alive until the scan request finishes, where the runtime supports it
    // deno-lint-ignore no-explicit-any
    (globalThis as any).EdgeRuntime?.waitUntil?.(p);
  } catch (e) {
    console.error("asset scan trigger error", e instanceof Error ? e.message : String(e));
  }
}

// â”€â”€ inventory â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
async function handleInventory(req: Request): Promise<Response> {
  const auth = await authenticateAgent(req);
  if ("res" in auth) {
    if (auth.res.status === 401 || auth.res.status === 410) await logAuthFailure(req, "inventory", auth.res.status);
    return auth.res;
  }
  const agent = auth.agent;
  const host = (await tenantForAgent(agent.id))?.hostname ?? agent.id;

  const parsed = await readJson(req);
  if (!parsed.ok) {
    await logEvent(agent.tenant_id, `agent ${host}`, "inventory.failed", agent.id, { status: parsed.res.status, reason: "unreadable body", ip: clientIp(req) });
    return parsed.res;
  }

  const { error } = await supabase.rpc("ingest_inventory", {
    p_agent_id: agent.id,
    p_payload: parsed.body,
    p_ip: clientIp(req),
  });
  if (error) {
    console.error("inventory ingest error", error.message);
    await logEvent(agent.tenant_id, `agent ${host}`, "inventory.failed", agent.id, { status: 500, reason: error.message, ip: clientIp(req) });
    return json(500, { error: "Internal error" });
  }
  const b = parsed.body;
  await logEvent(agent.tenant_id, `agent ${host}`, "inventory.ok", agent.id, {
    ip: clientIp(req),
    software: Array.isArray(b.software) ? b.software.length : 0,
    hotfixes: Array.isArray(b.hotfixes) ? b.hotfixes.length : 0,
    collectionErrors: Array.isArray(b.collectionErrors) ? b.collectionErrors.slice(0, 20) : [],
    agentVersion: str(b.agentVersion, 64),
  });
  triggerAssetScan(agent.id);
  return json(202, { received: true });
}

// â”€â”€ router â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
// installer download (Jamf / MDM): latest agent of a platform, authorised by an enrollment token
async function handleInstaller(req: Request): Promise<Response> {
  const ip = clientIp(req);
  const { data: allowed } = await supabase.rpc("agent_rate_limit_hit", { p_ip: ip, p_limit: ENROLL_RATE_LIMIT_PER_MIN });
  if (allowed === false) return json(429, { error: "Too many requests, retry later" });
  const token = bearer(req);
  if (!token || !token.startsWith("vx_enr_")) return json(401, { error: "Invalid enrollment token" });
  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.res;
  const platform = str(parsed.body.platform, 16) || "macos";
  if (platform !== "macos" && platform !== "linux") return json(400, { error: "Unsupported platform" });
  if (!AGENT_PLATFORMS.includes(platform === "macos" ? "mac" : platform)) return json(403, { error: "platform_not_allowed" });
  const arch = str(parsed.body.arch, 16) || "amd64";
  if (platform === "linux" && arch !== "amd64" && arch !== "arm64") return json(400, { error: "Unsupported CPU type" });
  const { data: r, error } = platform === "linux"
    ? await supabase.rpc("agent_installer_release_arch", { p_token_hash: await sha256Hex(token), p_platform: platform, p_arch: arch })
    : await supabase.rpc("agent_installer_release", { p_token_hash: await sha256Hex(token), p_platform: platform });
  if (error) {
    console.error("installer release error", error.message);
    return json(500, { error: "Internal error" });
  }
  const t = await tenantForToken(token);
  if (!r) {
    await logEvent(t?.tenant_id ?? null, `ip ${ip}`, "installer.rejected", null, {
      ip, platform, tokenPrefix: token.slice(0, 10), tokenKnown: !!t,
    });
    return json(t ? 404 : 401, { error: t ? "Token expired/revoked or no release available" : "Invalid enrollment token" });
  }
  const { data: blob, error: dlErr } = await supabase.storage.from("agent-installers").download(r.path);
  if (dlErr || !blob) {
    console.error("installer download error", dlErr?.message);
    return json(500, { error: "Internal error" });
  }
  await logEvent(t?.tenant_id ?? null, `ip ${ip}`, "installer.download", null, {
    ip, platform, version: r.version, tokenPrefix: token.slice(0, 10),
  });
  return new Response(blob.stream(), {
    status: 200,
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(blob.size),
      "x-vulnerix-version": r.version,
      "x-vulnerix-sha256": r.sha256,
      "x-vulnerix-signature": r.signature ?? "",
    },
  });
}

// Linux install / uninstall script (no token needed: the token is passed to the script as an argument,
// so it never appears in a URL or access log). Filled with the public agent-api URL.
async function handleInstallLinux(req: Request): Promise<Response> {
  const ip = clientIp(req);
  const { data: allowed } = await supabase.rpc("agent_rate_limit_hit", { p_ip: ip, p_limit: ENROLL_RATE_LIMIT_PER_MIN });
  if (allowed === false) return json(429, { error: "Too many requests, retry later" });
  const text = (t: string, status = 200) => new Response(t, { status, headers: { "Content-Type": "text/x-shellscript; charset=utf-8", "Cache-Control": "no-store" } });
  const { data: v } = await supabase.rpc("agent_latest_version", { p_platform: "linux" });
  if (!v) return text("#!/bin/bash\necho \"The Vulnerix Agent for Linux is not published yet.\"; exit 1\n", 503);
  const { data: blob, error } = await supabase.storage.from("agent-installers").download(`releases/linux/${v}/install-linux.sh`);
  if (error || !blob) {
    console.error("install-linux script error", error?.message);
    return text("#!/bin/bash\necho \"Vulnerix could not load the installer. Try again later.\"; exit 1\n", 500);
  }
  const proto = (req.headers.get("x-forwarded-proto") || "http").split(",")[0].trim();
  let host = (req.headers.get("x-forwarded-host") || req.headers.get("host") || "").split(",")[0].trim();
  const port = (req.headers.get("x-forwarded-port") || "").split(",")[0].trim();
  // Kong sends the port separately; keep it unless it is the default for the scheme
  if (host && !host.includes(":") && /^\d+$/.test(port) && !((proto === "http" && port === "80") || (proto === "https" && port === "443"))) {
    host = `${host}:${port}`;
  }
  const base = Deno.env.get("AGENT_PUBLIC_URL") || `${proto}://${host}/functions/v1/agent-api`;
  if (!/^https?:\/\/[A-Za-z0-9._:\/%-]+$/.test(base)) return text("#!/bin/bash\necho \"Vulnerix server address is not configured.\"; exit 1\n", 500);
  return text((await blob.text()).split("__VX_URL__").join(base));
}

serve(async (req: Request) => {
  try {
    const path = new URL(req.url).pathname.replace(/\/+$/, "");
    const m = /\/api\/agent\/v1\/(enroll|heartbeat|inventory|install-report|update-download|update-report|installer|install-linux)$/.exec(path);
    if (!m) return json(404, { error: "Not found" });
    if (m[1] === "install-linux" && (req.method === "GET" || req.method === "POST")) return await handleInstallLinux(req);
    if (req.method !== "POST") return json(405, { error: "Method not allowed" });
    switch (m[1]) {
      case "install-report": return await handleInstallReport(req);
      case "update-download": return await handleUpdateDownload(req);
      case "update-report": return await handleUpdateReport(req);
      case "installer": return await handleInstaller(req);
      case "enroll": return await handleEnroll(req);
      case "heartbeat": return await handleHeartbeat(req);
      default: return await handleInventory(req);
    }
  } catch (e) {
    console.error("agent-api unhandled", e instanceof Error ? e.message : String(e));
    return json(500, { error: "Internal error" });
  }
});
