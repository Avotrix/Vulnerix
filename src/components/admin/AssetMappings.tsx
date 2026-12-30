import { useCallback, useEffect, useMemo, useState } from "react";
import { Check, Loader2, Pencil, RefreshCw, RotateCcw, Search, Trash2, X } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useToast } from "@/hooks/use-toast";
import { supabase } from "@/integrations/supabase/client";

// Admin view of how installed software is mapped to NVD CPE vendor:product.
// Sources: cpe_resolution (NVD CPE dictionary lookups, or manual) and asset_software_aliases (reviewed patterns).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

interface Cand { vendor: string; product: string; title?: string; score: number }
interface Resolution {
  norm_key: string; raw_name_sample: string | null; raw_publisher_sample: string | null;
  cpe_vendor: string | null; cpe_product: string | null; confidence: number | null;
  status: "resolved" | "needs_review" | "unmatched" | "failed"; source: "nvd_api" | "manual";
  candidates: Cand[] | null; resolved_at: string; retry_after: string | null;
}
interface Alias { id: number; name_pattern: string; vendor: string; product: string }

const fmt = (v?: string | null) => (v ? new Date(v).toLocaleString() : "-");
const STATUS_LABEL: Record<string, string> = { resolved: "Resolved", needs_review: "Needs review", unmatched: "Not found", failed: "Lookup failed" };

export default function AssetMappings() {
  const { toast } = useToast();
  const [loading, setLoading] = useState(true);
  const [res, setRes] = useState<Resolution[]>([]);
  const [aliases, setAliases] = useState<Alias[]>([]);
  const [queued, setQueued] = useState(0);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [edit, setEdit] = useState<{ key: string; vendor: string; product: string } | null>(null);
  const [aliasEdit, setAliasEdit] = useState<{ id: number | null; pattern: string; vendor: string; product: string } | null>(null);
  const [rescanning, setRescanning] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error } = await db.rpc("admin_list_software_mappings");
    if (error) toast({ title: "Could not load mappings", description: error.message, variant: "destructive" });
    else { setRes(data?.resolutions || []); setAliases(data?.aliases || []); setQueued(data?.queued || 0); }
    setLoading(false);
  }, [toast]);
  useEffect(() => { load(); }, [load]);

  // re-run vulnerability matching on every asset so the change shows everywhere
  const rescanAll = useCallback(async () => {
    setRescanning(true);
    const { data: agents } = await db.from("agents").select("id").neq("status", "moved");
    let ok = 0;
    for (const a of agents || []) {
      const { error } = await db.functions.invoke("asset-cve-match", { body: { agentId: a.id } });
      if (!error) ok++;
    }
    setRescanning(false);
    toast({ title: "Assets re-scanned", description: `${ok} of ${(agents || []).length} asset(s) updated with the new mapping.` });
  }, [toast]);

  const run = async (key: string, fn: () => Promise<{ error: { message: string } | null }>, done: string) => {
    setBusy(key);
    const { error } = await fn();
    setBusy(null);
    if (error) { toast({ title: "Not saved", description: error.message, variant: "destructive" }); return; }
    toast({ title: done });
    setEdit(null); setAliasEdit(null);
    await load();
    rescanAll();
  };
  const setMapping = (r: Resolution, vendor: string | null, product: string | null, status: "resolved" | "unmatched") =>
    run(r.norm_key, () => db.rpc("admin_set_software_mapping", { p_norm_key: r.norm_key, p_vendor: vendor, p_product: product, p_status: status }),
      status === "resolved" ? `Mapped ${r.raw_name_sample} to ${vendor}:${product}` : `${r.raw_name_sample} marked as not in NVD`);
  const resetMapping = (r: Resolution) =>
    run(r.norm_key, () => db.rpc("admin_reset_software_mapping", { p_norm_key: r.norm_key }), `${r.raw_name_sample} will be looked up again on the next scan`);

  const match = (s: string) => !q || s.toLowerCase().includes(q.trim().toLowerCase());
  const rows = useMemo(() => res.filter((r) => match(`${r.raw_name_sample} ${r.raw_publisher_sample} ${r.cpe_vendor}:${r.cpe_product}`)), [res, q]); // eslint-disable-line react-hooks/exhaustive-deps
  const review = rows.filter((r) => r.status === "needs_review");
  const resolved = rows.filter((r) => r.status === "resolved");
  const notFound = rows.filter((r) => r.status === "unmatched" || r.status === "failed");
  const aliasRows = aliases.filter((a) => match(`${a.name_pattern} ${a.vendor}:${a.product}`));

  const editor = (r: Resolution) => edit?.key === r.norm_key ? (
    <div className="flex flex-wrap items-center gap-1">
      <Input className="h-8 w-36" placeholder="vendor" value={edit.vendor} onChange={(e) => setEdit({ ...edit, vendor: e.target.value.toLowerCase() })} />
      <span>:</span>
      <Input className="h-8 w-44" placeholder="product" value={edit.product} onChange={(e) => setEdit({ ...edit, product: e.target.value.toLowerCase() })} />
      <Button size="sm" className="h-8" disabled={busy === r.norm_key || !edit.vendor || !edit.product} onClick={() => setMapping(r, edit.vendor.trim(), edit.product.trim(), "resolved")}><Check className="h-4 w-4" /></Button>
      <Button size="sm" variant="ghost" className="h-8" onClick={() => setEdit(null)}><X className="h-4 w-4" /></Button>
    </div>
  ) : null;

  const nameCell = (r: Resolution) => (
    <TableCell>
      <div className="font-medium">{r.raw_name_sample || r.norm_key}</div>
      <div className="text-xs text-muted-foreground">{r.raw_publisher_sample || "no publisher"}</div>
    </TableCell>
  );
  const sourceBadge = (r: Resolution) => <Badge variant={r.source === "manual" ? "default" : "outline"}>{r.source === "manual" ? "Manual" : "NVD CPE"}</Badge>;
  const nvdLink = (v: string, p: string) => (
    <a className="text-accent hover:underline font-mono text-xs" target="_blank" rel="noopener noreferrer"
       href={`https://nvd.nist.gov/products/cpe/search/results?namingFormat=2.3&keyword=${encodeURIComponent(`cpe:2.3:a:${v}:${p}`)}`}>{v}:{p}</a>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">CVE Mapping</h1>
          <p className="text-sm text-muted-foreground">How installed software is matched to NVD products (vendor:product). Only resolved mappings are used to find CVEs. Changes re-scan all assets.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={load} disabled={loading}><RefreshCw className="h-4 w-4 mr-2" />Refresh</Button>
          <Button variant="outline" onClick={rescanAll} disabled={rescanning}>{rescanning ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <RefreshCw className="h-4 w-4 mr-2" />}Re-scan all assets</Button>
        </div>
      </div>
      <div className="relative max-w-md">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
        <Input className="pl-9" placeholder="Search software, publisher, vendor:product" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {loading ? <div className="flex justify-center py-12"><Loader2 className="h-6 w-6 animate-spin" /></div> : (
        <Tabs defaultValue={review.length ? "review" : "resolved"}>
          <TabsList className="flex-wrap h-auto">
            <TabsTrigger value="review">Needs review ({review.length})</TabsTrigger>
            <TabsTrigger value="resolved">NVD matches ({resolved.length})</TabsTrigger>
            <TabsTrigger value="notfound">Not found ({notFound.length})</TabsTrigger>
            <TabsTrigger value="aliases">Aliases ({aliasRows.length})</TabsTrigger>
          </TabsList>
          {queued > 0 && <p className="text-xs text-muted-foreground mt-2">{queued} software name(s) waiting for NVD lookup (runs every 5 minutes).</p>}

          <TabsContent value="review">
            <Card><CardHeader><CardTitle className="text-base">Needs review</CardTitle>
              <CardDescription>NVD returned possible products but the match was not certain. Approve the right one, enter another, or mark it as not in NVD. Not used for CVE matching until approved.</CardDescription></CardHeader>
              <CardContent className="p-0"><Table>
                <TableHeader><TableRow><TableHead>Software</TableHead><TableHead>NVD candidates (score)</TableHead><TableHead className="w-56">Action</TableHead></TableRow></TableHeader>
                <TableBody>
                  {review.map((r) => (
                    <TableRow key={r.norm_key}>
                      {nameCell(r)}
                      <TableCell><div className="space-y-1">
                        {(r.candidates || []).map((c) => (
                          <div key={`${c.vendor}:${c.product}`} className="flex items-center gap-2">
                            <Button size="sm" variant="outline" className="h-7" disabled={busy === r.norm_key} onClick={() => setMapping(r, c.vendor, c.product, "resolved")}><Check className="h-3 w-3 mr-1" />Approve</Button>
                            {nvdLink(c.vendor, c.product)}<span className="text-xs text-muted-foreground">{c.score}{c.title ? ` · ${c.title}` : ""}</span>
                          </div>
                        ))}
                        {editor(r)}
                      </div></TableCell>
                      <TableCell><div className="flex flex-col gap-1 items-start">
                        <Button size="sm" variant="ghost" className="h-7" onClick={() => setEdit({ key: r.norm_key, vendor: r.cpe_vendor || "", product: r.cpe_product || "" })}><Pencil className="h-3 w-3 mr-1" />Enter other</Button>
                        <Button size="sm" variant="ghost" className="h-7" disabled={busy === r.norm_key} onClick={() => setMapping(r, null, null, "unmatched")}><X className="h-3 w-3 mr-1" />Not in NVD</Button>
                      </div></TableCell>
                    </TableRow>
                  ))}
                  {review.length === 0 && <TableRow><TableCell colSpan={3} className="text-center text-muted-foreground">Nothing to review</TableCell></TableRow>}
                </TableBody></Table></CardContent></Card>
          </TabsContent>

          <TabsContent value="resolved">
            <Card><CardHeader><CardTitle className="text-base">NVD matches</CardTitle>
              <CardDescription>Software resolved from the NVD CPE dictionary or set by an admin. Manual entries are never overwritten by NVD lookups.</CardDescription></CardHeader>
              <CardContent className="p-0"><Table>
                <TableHeader><TableRow><TableHead>Software</TableHead><TableHead>Mapped to</TableHead><TableHead>Score</TableHead><TableHead>Source</TableHead><TableHead>Updated</TableHead><TableHead className="w-40">Action</TableHead></TableRow></TableHeader>
                <TableBody>
                  {resolved.map((r) => (
                    <TableRow key={r.norm_key}>
                      {nameCell(r)}
                      <TableCell>{editor(r) || (r.cpe_vendor && r.cpe_product ? nvdLink(r.cpe_vendor, r.cpe_product) : "-")}</TableCell>
                      <TableCell>{r.confidence ?? "-"}</TableCell>
                      <TableCell>{sourceBadge(r)}</TableCell>
                      <TableCell className="text-xs">{fmt(r.resolved_at)}</TableCell>
                      <TableCell><div className="flex gap-1">
                        <Button size="sm" variant="ghost" className="h-7" title="Edit" onClick={() => setEdit({ key: r.norm_key, vendor: r.cpe_vendor || "", product: r.cpe_product || "" })}><Pencil className="h-3 w-3" /></Button>
                        <Button size="sm" variant="ghost" className="h-7" title="Wrong: mark not in NVD" disabled={busy === r.norm_key} onClick={() => setMapping(r, null, null, "unmatched")}><X className="h-3 w-3" /></Button>
                        <Button size="sm" variant="ghost" className="h-7" title="Look up again" disabled={busy === r.norm_key} onClick={() => resetMapping(r)}><RotateCcw className="h-3 w-3" /></Button>
                      </div></TableCell>
                    </TableRow>
                  ))}
                  {resolved.length === 0 && <TableRow><TableCell colSpan={6} className="text-center text-muted-foreground">No matches yet</TableCell></TableRow>}
                </TableBody></Table></CardContent></Card>
          </TabsContent>

          <TabsContent value="notfound">
            <Card><CardHeader><CardTitle className="text-base">Not found in NVD</CardTitle>
              <CardDescription>No NVD product was found (re-checked automatically after 30 days). If you know the NVD product, set it here.</CardDescription></CardHeader>
              <CardContent className="p-0"><Table>
                <TableHeader><TableRow><TableHead>Software</TableHead><TableHead>Status</TableHead><TableHead>Next re-check</TableHead><TableHead>Set mapping</TableHead><TableHead className="w-24">Action</TableHead></TableRow></TableHeader>
                <TableBody>
                  {notFound.map((r) => (
                    <TableRow key={r.norm_key}>
                      {nameCell(r)}
                      <TableCell><Badge variant="outline">{STATUS_LABEL[r.status]}</Badge> {r.source === "manual" && sourceBadge(r)}</TableCell>
                      <TableCell className="text-xs">{r.source === "manual" ? "never (manual)" : fmt(r.retry_after)}</TableCell>
                      <TableCell>{editor(r) || <Button size="sm" variant="ghost" className="h-7" onClick={() => setEdit({ key: r.norm_key, vendor: "", product: "" })}><Pencil className="h-3 w-3 mr-1" />Enter vendor:product</Button>}</TableCell>
                      <TableCell><Button size="sm" variant="ghost" className="h-7" title="Look up again" disabled={busy === r.norm_key} onClick={() => resetMapping(r)}><RotateCcw className="h-3 w-3" /></Button></TableCell>
                    </TableRow>
                  ))}
                  {notFound.length === 0 && <TableRow><TableCell colSpan={5} className="text-center text-muted-foreground">Nothing here</TableCell></TableRow>}
                </TableBody></Table></CardContent></Card>
          </TabsContent>

          <TabsContent value="aliases">
            <Card><CardHeader><CardTitle className="text-base">Aliases</CardTitle>
              <CardDescription>Reviewed name patterns (regular expression, case-insensitive) checked before any NVD lookup. Use for software whose name differs from NVD.</CardDescription></CardHeader>
              <CardContent className="p-0"><Table>
                <TableHeader><TableRow><TableHead>Name pattern</TableHead><TableHead>Vendor</TableHead><TableHead>Product</TableHead><TableHead className="w-28">Action</TableHead></TableRow></TableHeader>
                <TableBody>
                  {aliasEdit && aliasEdit.id === null && (
                    <TableRow>
                      <TableCell><Input className="h-8" placeholder="^my app" value={aliasEdit.pattern} onChange={(e) => setAliasEdit({ ...aliasEdit, pattern: e.target.value })} /></TableCell>
                      <TableCell><Input className="h-8" placeholder="vendor" value={aliasEdit.vendor} onChange={(e) => setAliasEdit({ ...aliasEdit, vendor: e.target.value.toLowerCase() })} /></TableCell>
                      <TableCell><Input className="h-8" placeholder="product" value={aliasEdit.product} onChange={(e) => setAliasEdit({ ...aliasEdit, product: e.target.value.toLowerCase() })} /></TableCell>
                      <TableCell><div className="flex gap-1">
                        <Button size="sm" className="h-8" disabled={busy === "alias:new"} onClick={() => run("alias:new", () => db.rpc("admin_save_software_alias", { p_id: null, p_pattern: aliasEdit.pattern, p_vendor: aliasEdit.vendor.trim(), p_product: aliasEdit.product.trim() }), "Alias added")}><Check className="h-4 w-4" /></Button>
                        <Button size="sm" variant="ghost" className="h-8" onClick={() => setAliasEdit(null)}><X className="h-4 w-4" /></Button>
                      </div></TableCell>
                    </TableRow>
                  )}
                  {aliasRows.map((a) => aliasEdit?.id === a.id ? (
                    <TableRow key={a.id}>
                      <TableCell><Input className="h-8" value={aliasEdit.pattern} onChange={(e) => setAliasEdit({ ...aliasEdit, pattern: e.target.value })} /></TableCell>
                      <TableCell><Input className="h-8" value={aliasEdit.vendor} onChange={(e) => setAliasEdit({ ...aliasEdit, vendor: e.target.value.toLowerCase() })} /></TableCell>
                      <TableCell><Input className="h-8" value={aliasEdit.product} onChange={(e) => setAliasEdit({ ...aliasEdit, product: e.target.value.toLowerCase() })} /></TableCell>
                      <TableCell><div className="flex gap-1">
                        <Button size="sm" className="h-8" disabled={busy === `alias:${a.id}`} onClick={() => run(`alias:${a.id}`, () => db.rpc("admin_save_software_alias", { p_id: a.id, p_pattern: aliasEdit.pattern, p_vendor: aliasEdit.vendor.trim(), p_product: aliasEdit.product.trim() }), "Alias saved")}><Check className="h-4 w-4" /></Button>
                        <Button size="sm" variant="ghost" className="h-8" onClick={() => setAliasEdit(null)}><X className="h-4 w-4" /></Button>
                      </div></TableCell>
                    </TableRow>
                  ) : (
                    <TableRow key={a.id}>
                      <TableCell className="font-mono text-xs">{a.name_pattern}</TableCell>
                      <TableCell colSpan={2}>{nvdLink(a.vendor, a.product)}</TableCell>
                      <TableCell><div className="flex gap-1">
                        <Button size="sm" variant="ghost" className="h-7" onClick={() => setAliasEdit({ id: a.id, pattern: a.name_pattern, vendor: a.vendor, product: a.product })}><Pencil className="h-3 w-3" /></Button>
                        <Button size="sm" variant="ghost" className="h-7" disabled={busy === `alias:${a.id}`} onClick={() => { if (window.confirm(`Delete alias ${a.name_pattern}?`)) run(`alias:${a.id}`, () => db.rpc("admin_delete_software_alias", { p_id: a.id }), "Alias deleted"); }}><Trash2 className="h-3 w-3" /></Button>
                      </div></TableCell>
                    </TableRow>
                  ))}
                </TableBody></Table>
                <div className="p-3"><Button size="sm" variant="outline" onClick={() => setAliasEdit({ id: null, pattern: "", vendor: "", product: "" })}>Add alias</Button></div>
              </CardContent></Card>
          </TabsContent>
        </Tabs>
      )}
    </div>
  );
}
