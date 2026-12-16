import { useEffect, useState } from "react";
import { Copy, Download, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import {
  AgentReleaseInfo, assetsApi, copyText, downloadInstallZip, LINUX_UNINSTALL_LOCAL, linuxInstallCommand, linuxUninstallCommand, downloadMacInstallZip, installZipFileName, latestRelease, macZipFileName, msiexecCommand,
} from "@/lib/assetsApi";
import { plansApi, remainingAssets, TenantPlanUsage } from "@/lib/plans";

interface TokenFormProps {
  tenantId: string;
  onCreated: (token: string) => void;
}

/** Windows token form: label, expiry (default 30 days), optional max uses. */
export const TokenForm = ({ tenantId, onCreated }: TokenFormProps) => {
  const { toast } = useToast();
  const [label, setLabel] = useState("");
  const [days, setDays] = useState("30");
  const [maxUses, setMaxUses] = useState("");
  const [busy, setBusy] = useState(false);
  const [plan, setPlan] = useState<TenantPlanUsage | null>(null);
  useEffect(() => { plansApi.tenant(tenantId).then(setPlan).catch(() => setPlan(null)); }, [tenantId]);
  const atLimit = !!plan && plan.assets_used >= plan.asset_limit;
  const left = plan ? remainingAssets(plan) : null;
  const maxAllowed = left === null ? null : Math.max(left, 1);
  const typed = maxUses.trim() ? Number(maxUses) : null;
  const maxUsesError = maxAllowed !== null && typed !== null && typed > maxAllowed
    ? `Max ${maxAllowed}: the ${plan!.name} plan allows ${left} more PC(s). Upgrade the plan for more.`
    : null;

  const submit = async () => {
    const d = parseInt(days, 10);
    const m = maxUses.trim() ? parseInt(maxUses, 10) : null;
    if (maxUsesError) {
      toast({ title: "Max uses too high", description: maxUsesError, variant: "destructive" });
      return;
    }
    if (!Number.isFinite(d) || d < 1) {
      toast({ title: "Expiry must be at least 1 day", variant: "destructive" });
      return;
    }
    if (m !== null && (!Number.isFinite(m) || m < 1)) {
      toast({ title: "Max uses must be at least 1", variant: "destructive" });
      return;
    }
    setBusy(true);
    try {
      const res = await assetsApi.createToken({
        tenantId,
        label: label.trim() || null,
        expiresAt: new Date(Date.now() + d * 86400000).toISOString(),
        maxUses: m,
      });
      onCreated(res.token);
    } catch (e) {
      toast({ title: "Could not create token", description: (e as Error).message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      {plan && (
        <div className={`rounded-md border px-3 py-2 text-xs ${atLimit ? "border-destructive bg-destructive/5 text-destructive" : "border-border bg-muted/30 text-muted-foreground"}`}>
          {plan.name} plan · {plan.assets_used} / {plan.asset_limit} assets used.
          {atLimit ? " The limit is reached: a new token can only re-install PCs that are already registered. Upgrade the plan to add new PCs." : ` Up to ${plan.asset_limit - plan.assets_used} more PC(s) can be added.`}
        </div>
      )}
      <div className="space-y-2">
        <Label htmlFor="tok-label">Label (optional)</Label>
        <Input id="tok-label" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Finance laptops" />
        <p className="text-xs text-muted-foreground">Shown in the token list so you can tell tokens apart, e.g. "GPO rollout" or "Vignesh laptop".</p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-2">
          <Label htmlFor="tok-days">Expires in (days)</Label>
          <Input id="tok-days" type="number" min={1} value={days} onChange={(e) => setDays(e.target.value)} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="tok-max">Max uses (optional)</Label>
          <Input id="tok-max" type="number" min={1} max={maxAllowed ?? undefined} value={maxUses}
            aria-invalid={!!maxUsesError} className={maxUsesError ? "border-destructive focus-visible:ring-destructive" : ""}
            onChange={(e) => setMaxUses(e.target.value)}
            placeholder={maxAllowed !== null ? `Up to ${maxAllowed}` : "Unlimited"} />
          {maxUsesError && <p className="text-xs text-destructive">{maxUsesError}</p>}
        </div>
        <p className="col-span-2 text-xs text-muted-foreground -mt-1">
          After it expires or reaches max uses, the token cannot add new PCs. PCs already installed keep reporting.
          Use 1 for a single PC; leave empty for GPO roll-outs.
        </p>
      </div>
      <Button variant="accent" onClick={submit} disabled={busy || !!maxUsesError} className="w-full">
        {busy && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
        Generate token
      </Button>
    </div>
  );
};

interface InstallPanelProps {
  token: string;
  clientName: string;
}

/** Shows the token once, the install-<client>.cmd + MSI downloads and the msiexec command. */
export const InstallPanel = ({ token, clientName }: InstallPanelProps) => {
  const { toast } = useToast();
  const [msiUrl, setMsiUrl] = useState<string | null>(null);
  const [msiLoading, setMsiLoading] = useState(true);
  const command = msiexecCommand(token, "VulnerixAgent.msi");

  useEffect(() => {
    let live = true;
    assetsApi.getMsiUrl().then((u) => {
      if (live) {
        setMsiUrl(u);
        setMsiLoading(false);
      }
    });
    return () => {
      live = false;
    };
  }, []);

  const copy = async (text: string, what: string) => {
    try {
      await copyText(text);
      toast({ title: `${what} copied` });
    } catch {
      toast({ title: "Copy failed", variant: "destructive" });
    }
  };

  const [zipBusy, setZipBusy] = useState(false);
  const downloadZip = async () => {
    setZipBusy(true);
    try {
      await downloadInstallZip(token, clientName);
    } catch (e) {
      toast({ title: "Download failed", description: (e as Error).message, variant: "destructive" });
    } finally {
      setZipBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label>Enrollment token (shown once, copy it now)</Label>
        <div className="flex gap-2">
          <Input readOnly value={token} className="font-mono text-xs" />
          <Button variant="outline" size="icon" onClick={() => copy(token, "Token")}>
            <Copy className="h-4 w-4" />
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {msiLoading ? (
          <Button variant="accent" disabled>
            <Loader2 className="h-4 w-4 mr-2 animate-spin" />
            Preparing download
          </Button>
        ) : msiUrl ? (
          <Button variant="accent" onClick={downloadZip} disabled={zipBusy}>
            {zipBusy ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Download className="h-4 w-4 mr-2" />}
            {installZipFileName(clientName)}
          </Button>
        ) : (
          <Button variant="outline" disabled>
            MSI not uploaded yet
          </Button>
        )}
      </div>
      <p className="text-xs text-muted-foreground">
        Extract the zip on the Windows PC, right-click <b>install.cmd</b> and choose <b>Run as administrator</b>.
        The result is written to <b>vulnerix-install-result.txt</b> in the same folder.
      </p>
      <div className="space-y-2">
        <Label>Command for GPO, Intune or RMM deployment</Label>
        <div className="flex gap-2">
          <pre className="flex-1 text-xs bg-muted rounded-md p-3 whitespace-pre-wrap break-all">{command}</pre>
          <Button variant="outline" size="icon" onClick={() => copy(command, "Command")}>
            <Copy className="h-4 w-4" />
          </Button>
        </div>
      </div>
    </div>
  );
};

/** Mac: shows the token once and the Vulnerix-Agent-<client>-macOS-<version>.zip download. */
export const MacInstallPanel = ({ token, clientName }: InstallPanelProps) => {
  const { toast } = useToast();
  const [rel, setRel] = useState<AgentReleaseInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    latestRelease("macos").then((r) => {
      if (live) {
        setRel(r);
        setLoading(false);
      }
    });
    return () => {
      live = false;
    };
  }, []);

  const copy = async (text: string, what: string) => {
    try {
      await copyText(text);
      toast({ title: `${what} copied` });
    } catch {
      toast({ title: "Copy failed", variant: "destructive" });
    }
  };

  const download = async () => {
    if (!rel) return;
    setBusy(true);
    try {
      await downloadMacInstallZip(token, clientName, rel);
    } catch (e) {
      toast({ title: "Download failed", description: (e as Error).message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <Label>Enrollment token (shown once, copy it now)</Label>
        <div className="flex gap-2">
          <Input readOnly value={token} className="font-mono text-xs" />
          <Button variant="outline" size="icon" onClick={() => copy(token, "Token")}>
            <Copy className="h-4 w-4" />
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {loading ? (
          <Button variant="accent" disabled>
            <Loader2 className="h-4 w-4 mr-2 animate-spin" />
            Preparing download
          </Button>
        ) : rel ? (
          <Button variant="accent" onClick={download} disabled={busy}>
            {busy ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Download className="h-4 w-4 mr-2" />}
            {macZipFileName(clientName, rel.version)}
          </Button>
        ) : (
          <Button variant="outline" disabled>
            Mac agent not published yet
          </Button>
        )}
      </div>
      <div className="text-xs text-muted-foreground space-y-1">
        <p>Needs macOS 12 Monterey or later (Apple Silicon or Intel) and an administrator account.</p>
        <p>
          Unzip on the Mac, open <b>Terminal</b>, type <b>cd</b> and a space, drag the unzipped folder onto the window and press Return,
          then run <b>sudo bash install.sh</b>. The installer ends with SUCCESS; if it fails, a report zip is saved on the Desktop.
        </p>
        <p>
          For Jamf Pro or another MDM, add <b>jamf-install.sh</b> from the zip as a script (parameter 4 = token, parameter 5 = server URL,
          both already filled in). It downloads the agent from Vulnerix itself.
        </p>
      </div>
    </div>
  );
};

/** Linux: token once, the one-line install command and both uninstall commands. */
export const LinuxInstallPanel = ({ token }: { token: string }) => {
  const { toast } = useToast();
  const [rel, setRel] = useState<AgentReleaseInfo | null | undefined>(undefined);
  useEffect(() => { latestRelease("linux").then(setRel); }, []);
  const copy = async (text: string, what: string) => {
    try { await copyText(text); toast({ title: `${what} copied` }); }
    catch { toast({ title: "Copy failed", variant: "destructive" }); }
  };
  const cmd = linuxInstallCommand(token);
  const row = (label: string, text: string, what: string) => (
    <div className="space-y-2">
      <Label>{label}</Label>
      <div className="flex gap-2">
        <pre className="flex-1 text-xs bg-muted rounded-md p-3 whitespace-pre-wrap break-all">{text}</pre>
        <Button variant="outline" size="icon" onClick={() => copy(text, what)}><Copy className="h-4 w-4" /></Button>
      </div>
    </div>
  );
  return (
    <div className="space-y-4">
      {rel === null && <p className="text-sm text-destructive">The Linux agent is not published yet.</p>}
      {row("Install command (run on the Linux machine; the token is shown once)", cmd, "Install command")}
      <p className="text-xs text-muted-foreground">
        Needs root, systemd, curl and openssl, on amd64 or arm64 (Ubuntu, Debian, RHEL, Rocky, Alma, CentOS Stream, Fedora,
        Amazon Linux, openSUSE/SLES, Arch). The command ends with SUCCESS; the result is in /var/log/vulnerix/install-result.txt.
        Run it again to reinstall; the machine keeps its asset.
      </p>
      {row("Uninstall (on the machine)", LINUX_UNINSTALL_LOCAL, "Uninstall command")}
      {row("Uninstall (if the agent folder is gone)", linuxUninstallCommand(), "Uninstall command")}
      <p className="text-xs text-muted-foreground">After uninstalling, retire the machine in Vulnerix: Assets &gt; this machine &gt; Retire agent.</p>
    </div>
  );
};