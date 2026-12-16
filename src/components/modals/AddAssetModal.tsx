import { useEffect, useState } from "react";
import { Apple, Monitor, Server } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { assetsApi, Tenant } from "@/lib/assetsApi";
import { InstallPanel, LinuxInstallPanel, MacInstallPanel, TokenForm } from "@/components/modals/AgentInstallPanel";
import { AGENT_GRID, AGENT_PLATFORMS, AGENT_TARGET } from "@/lib/platforms";

interface AddAssetModalProps {
  isOpen: boolean;
  onClose: () => void;
  tenants: Tenant[];
  defaultTenantId?: string;
  onTenantsChanged: () => void;
}

const NEW_CLIENT = "__new__";

const AddAssetModal = ({ isOpen, onClose, tenants, defaultTenantId, onTenantsChanged }: AddAssetModalProps) => {
  const { toast } = useToast();
  const [tenantId, setTenantId] = useState<string>("");
  const [newName, setNewName] = useState("");
  const [os, setOs] = useState<"windows" | "mac" | "linux" | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [tokenClient, setTokenClient] = useState("");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setTenantId(defaultTenantId || "");
      setNewName("");
      setOs(null);
      setToken(null);
    }
  }, [isOpen, defaultTenantId]);

  // Step 1 -> client chosen (or created), then step 2 shows OS choice.
  const clientReady = tenantId && tenantId !== NEW_CLIENT;

  const createClient = async () => {
    const name = newName.trim();
    if (!name) return;
    setCreating(true);
    try {
      const c = await assetsApi.createClient(name);
      onTenantsChanged();
      setTenantId(c.id);
      setTokenClient(c.name);
    } catch (e) {
      toast({ title: "Could not create client", description: (e as Error).message, variant: "destructive" });
    } finally {
      setCreating(false);
    }
  };

  const clientName = tenants.find((t) => t.id === tenantId)?.name || tokenClient;

  return (
    <Dialog open={isOpen} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Add Asset</DialogTitle>
          <DialogDescription>Install the Vulnerix agent on {AGENT_TARGET} and it will appear under the chosen client.</DialogDescription>
        </DialogHeader>

        {token ? (
          os === "mac" ? <MacInstallPanel token={token} clientName={clientName} /> : os === "linux" ? <LinuxInstallPanel token={token} /> : <InstallPanel token={token} clientName={clientName} />
        ) : (
          <div className="space-y-5">
            <div className="space-y-2">
              <Label>Client</Label>
              <Select value={tenantId} onValueChange={(v) => { setTenantId(v); setOs(null); }}>
                <SelectTrigger>
                  <SelectValue placeholder="Select a client" />
                </SelectTrigger>
                <SelectContent>
                  {tenants.map((t) => (
                    <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>
                  ))}
                  <SelectItem value={NEW_CLIENT}>+ New client</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {tenantId === NEW_CLIENT && (
              <div className="space-y-2">
                <Label htmlFor="new-client">New client name</Label>
                <div className="flex gap-2">
                  <Input id="new-client" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Acme Corp" />
                  <Button variant="accent" onClick={createClient} disabled={creating || !newName.trim()}>Create</Button>
                </div>
              </div>
            )}

            {clientReady && (
              <div className="space-y-2">
                <Label>Operating system</Label>
                <div className={`grid ${AGENT_GRID} gap-3`}>
                  {AGENT_PLATFORMS.includes("windows") && (<Button variant={os === "windows" ? "accent" : "outline"} className="h-16" onClick={() => setOs("windows")}>
                    <Monitor className="h-5 w-5 mr-2" /> Windows
                  </Button>)}
                  {AGENT_PLATFORMS.includes("mac") && (<Button variant={os === "mac" ? "accent" : "outline"} className="h-16" onClick={() => setOs("mac")}>
                    <Apple className="h-5 w-5 mr-2" /> Mac
                  </Button>)}
                  {AGENT_PLATFORMS.includes("linux") && (<Button variant={os === "linux" ? "accent" : "outline"} className="h-16" onClick={() => setOs("linux")}>
                    <Server className="h-5 w-5 mr-2" /> Linux
                  </Button>)}
                </div>
              </div>
            )}

            {clientReady && os && (
              <TokenForm
                key={os}
                tenantId={tenantId}
                onCreated={(t) => {
                  setTokenClient(clientName);
                  setToken(t);
                }}
              />
            )}
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
};

export default AddAssetModal;
