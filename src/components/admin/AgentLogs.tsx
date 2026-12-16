import { Fragment, useEffect, useMemo, useState } from "react";
import { Loader2, RefreshCw, Search } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { AgentLog, assetsApi } from "@/lib/assetsApi";

const GROUPS: Record<string, string> = {
  all: "All agent & install events",
  install: "Install reports (from install.cmd)",
  enroll: "Registration",
  inventory: "Inventory uploads",
  rejected: "Rejected connections",
  scan: "Vulnerability scans",
  admin: "Admin actions",
};
const groupOf = (action: string): string => {
  if (action.startsWith("install.")) return "install";
  if (action.startsWith("enroll") || action === "agent.enroll") return "enroll";
  if (action.startsWith("inventory.")) return "inventory";
  if (action.endsWith(".rejected")) return "rejected";
  if (action.startsWith("scan.")) return "scan";
  return "admin";
};
const isBad = (a: string) => /failed|rejected|not_confirmed/.test(a);
const isGood = (a: string) => /\.ok$|install\.success|agent\.enroll/.test(a);

const summary = (l: AgentLog): string => {
  const d = (l.details || {}) as Record<string, unknown>;
  const parts: string[] = [];
  for (const k of ["hostname", "ip", "reason", "step", "msiexecCode", "status", "software", "hotfixes", "tokenPrefix", "os"]) {
    if (d[k] !== undefined && d[k] !== null && d[k] !== "") parts.push(`${k}: ${String(d[k])}`);
  }
  return parts.join(" · ");
};

/** Admin panel: Agent & install logs (audit_log). */
const AgentLogs = () => {
  const [logs, setLogs] = useState<AgentLog[]>([]);
  const [loading, setLoading] = useState(true);
  const [group, setGroup] = useState("all");
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<number | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      setLogs(await assetsApi.listAgentLogs(1000));
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    load();
  }, []);

  const rows = useMemo(() => {
    const s = q.trim().toLowerCase();
    return logs.filter(
      (l) =>
        (group === "all" || groupOf(l.action) === group) &&
        (!s || `${l.action} ${l.actor} ${l.client} ${l.target_id} ${JSON.stringify(l.details)}`.toLowerCase().includes(s)),
    );
  }, [logs, group, q]);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Agent &amp; install logs</CardTitle>
        <CardDescription>
          Install results sent by install.cmd, agent registrations, inventory uploads, rejected connections, scans and admin actions.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input className="pl-9" placeholder="Search hostname, IP, error..." value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <Select value={group} onValueChange={setGroup}>
            <SelectTrigger className="sm:w-72"><SelectValue /></SelectTrigger>
            <SelectContent>
              {Object.entries(GROUPS).map(([k, v]) => (
                <SelectItem key={k} value={k}>{v}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button variant="outline" onClick={load} disabled={loading}>
            {loading ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <RefreshCw className="h-4 w-4 mr-2" />} Refresh
          </Button>
        </div>
        <div className="border rounded-md overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Time</TableHead>
                <TableHead>Client</TableHead>
                <TableHead>Event</TableHead>
                <TableHead>Who</TableHead>
                <TableHead>Details</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 && (
                <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground">{loading ? "Loading..." : "No events"}</TableCell></TableRow>
              )}
              {rows.map((l) => (
                <Fragment key={l.id}>
                  <TableRow className="cursor-pointer" onClick={() => setOpen(open === l.id ? null : l.id)}>
                    <TableCell className="whitespace-nowrap text-xs">{new Date(l.at).toLocaleString()}</TableCell>
                    <TableCell className="text-xs">{l.client || "—"}</TableCell>
                    <TableCell>
                      <Badge variant={isBad(l.action) ? "destructive" : isGood(l.action) ? "default" : "secondary"}>{l.action}</Badge>
                    </TableCell>
                    <TableCell className="text-xs">{l.actor || "—"}</TableCell>
                    <TableCell className="text-xs max-w-[480px] truncate">{summary(l)}</TableCell>
                  </TableRow>
                  {open === l.id && (
                    <TableRow>
                      <TableCell colSpan={5}>
                        <pre className="text-xs bg-muted p-3 rounded whitespace-pre-wrap break-all">
                          {(l.details as Record<string, unknown> | null)?.details
                            ? String((l.details as Record<string, unknown>).details)
                            : JSON.stringify(l.details, null, 2)}
                        </pre>
                      </TableCell>
                    </TableRow>
                  )}
                </Fragment>
              ))}
            </TableBody>
          </Table>
        </div>
      </CardContent>
    </Card>
  );
};

export default AgentLogs;
