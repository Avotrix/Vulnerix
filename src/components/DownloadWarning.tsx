import { AlertTriangle } from "lucide-react";
import { Link } from "react-router-dom";
import { DOWNLOAD_NAMES, downloadText, formatIst, isProblem, useDownloads } from "@/lib/downloads";

/** Tells admins that the NVD or CERT-In download failed, is incomplete or did not run. Hidden when all is well. */
export const DownloadWarning = () => {
  const { data = [] } = useDownloads();
  const problems = data.filter(isProblem);
  if (problems.length === 0) return null;

  return (
    <section role="alert" className="flex gap-3 rounded-xl border border-severity-high/40 bg-severity-high/10 p-4">
      <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-severity-high" />
      <div className="min-w-0 space-y-2 text-sm">
        <h2 className="font-semibold text-foreground">New vulnerabilities may be missing</h2>
        <ul className="space-y-1 text-foreground">
          {problems.map((d) => (
            <li key={d.source} className="[overflow-wrap:anywhere]">
              <span className="font-medium">{DOWNLOAD_NAMES[d.source]}:</span> {downloadText(d)}
              {d.state === "failed" && <span className="text-muted-foreground"> Last complete: {d.ok_at ? formatIst(d.ok_at) : "none recorded yet"}.</span>}
            </li>
          ))}
        </ul>
        <p className="text-muted-foreground">
          Vulnerix tries again at the next scheduled time and picks up what it missed.{" "}
          <Link to="/admin/panel?tab=health" className="font-medium text-foreground underline underline-offset-2">System Health</Link>
        </p>
      </div>
    </section>
  );
};
