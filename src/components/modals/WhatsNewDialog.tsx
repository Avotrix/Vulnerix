import { useEffect, useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { AgentPlatform, assetsApi, canSelfUpdate, compareVersions } from "@/lib/assetsApi";

type Release = { version: string; platform?: AgentPlatform; notes: string | null; created_at: string };

/** "Update available" details: what changed since the installed version and how to update this PC. */
export default function WhatsNewDialog({ open, onOpenChange, installed, hostname, platform = "windows" }: {
  open: boolean; onOpenChange: (o: boolean) => void; installed: string | null; hostname: string | null; platform?: AgentPlatform;
}) {
  const { toast } = useToast();
  const [releases, setReleases] = useState<Release[] | null>(null);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    if (open && releases === null) assetsApi.releaseNotes().then(setReleases);
  }, [open, releases]);

  const newer = (releases || []).filter((r) => (r.platform ?? "windows") === platform && compareVersions(r.version, installed) > 0);
  const latest = newer[0]?.version;

  const download = async () => {
    setDownloading(true);
    const url = await assetsApi.getMsiUrl();
    setDownloading(false);
    if (!url) { toast({ title: "Installer not available", description: "Try again later.", variant: "destructive" }); return; }
    window.location.href = url;
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>What's new{latest ? ` in ${latest}` : ""}</DialogTitle>
          <DialogDescription>{hostname || (platform === "macos" ? "This Mac" : platform === "linux" ? "This machine" : "This PC")} runs agent {installed || "unknown"}.</DialogDescription>
        </DialogHeader>
        {releases === null ? <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin" /></div> : (
          <div className="space-y-5 text-sm">
            <div className="space-y-3 max-h-64 overflow-y-auto">
              {newer.map((r) => (
                <div key={r.version}>
                  <p className="font-medium">{r.version} <span className="text-xs text-muted-foreground font-normal">· {new Date(r.created_at).toLocaleDateString()}</span></p>
                  <p className="text-muted-foreground">{r.notes || "Improvements and fixes."}</p>
                </div>
              ))}
              {newer.length === 0 && <p className="text-muted-foreground">This {platform === "macos" ? "Mac" : platform === "linux" ? "machine" : "PC"} is up to date.</p>}
            </div>
            {newer.length > 0 && platform === "macos" && (
              <div className="rounded-lg border border-border p-3 space-y-2">
                <p className="font-medium">How to update</p>
                <ol className="list-decimal pl-5 space-y-1 text-muted-foreground">
                  <li>Open Assets &gt; Add Asset &gt; Mac and download the Mac package (a new token is fine; this Mac keeps its history).</li>
                  <li>On {hostname || "the Mac"}, unzip it and run <span className="font-mono">sudo bash install.sh</span> in Terminal.</li>
                </ol>
                {canSelfUpdate(installed, "macos") && <p className="text-xs text-muted-foreground">This Mac can also receive updates automatically.</p>}
              </div>
            )}
            {newer.length > 0 && platform === "linux" && (
              <div className="rounded-lg border border-border p-3 space-y-2">
                <p className="font-medium">How to update</p>
                <p className="text-muted-foreground">Run the Linux install command again on {hostname || "the machine"} (Assets &gt; Add Asset &gt; Linux). It keeps the same asset and history.</p>
                {canSelfUpdate(installed, "linux") && <p className="text-xs text-muted-foreground">This machine can also receive updates automatically.</p>}
              </div>
            )}
            {newer.length > 0 && platform === "windows" && (
              <div className="rounded-lg border border-border p-3 space-y-2">
                <p className="font-medium">How to update</p>
                <ol className="list-decimal pl-5 space-y-1 text-muted-foreground">
                  <li>Download the installer below and copy it to {hostname || "the PC"}.</li>
                  <li>Double-click <span className="font-mono">VulnerixAgent.msi</span> and approve the administrator prompt.</li>
                  <li>Within about 5 minutes this page shows the new version. The PC keeps its history; no token is needed.</li>
                </ol>
                {canSelfUpdate(installed) && <p className="text-xs text-muted-foreground">This PC can also receive updates automatically.</p>}
                <Button data-demo-lock size="sm" onClick={download} disabled={downloading}>
                  {downloading ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Download className="h-4 w-4 mr-2" />}Download {latest}
                </Button>
              </div>
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
