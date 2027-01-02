import { CalendarX2 } from "lucide-react";
import { formatDay, type Support, supportText } from "@/lib/support";
import { cn } from "@/lib/utils";

const TONE: Record<Support["status"], string> = {
  ended: "rounded-full px-2 py-0.5 font-semibold bg-severity-critical/15 text-severity-critical",
  soon: "rounded-full px-2 py-0.5 font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-400",
  supported: "text-muted-foreground",
};

/** `support` undefined = not loaded (shows nothing), null = no data for this product.
 *  `problemsOnly` hides "supported" and "unknown"; `plain` leaves out the link. */
export const SupportBadge = ({ support, problemsOnly, plain }: { support?: Support | null; problemsOnly?: boolean; plain?: boolean }) => {
  if (support === undefined || (problemsOnly && (!support || support.status === "supported"))) return null;
  if (support === null)
    return (
      <span className="text-xs text-muted-foreground" title="No end-of-support date was found for this product and version. This does not mean it is supported.">
        Support date unknown
      </span>
    );
  const text = (
    <span
      className={cn("inline-flex items-center gap-1 text-xs whitespace-nowrap", TONE[support.status])}
      title={`${support.label} ${support.cycle}: ${support.status === "ended" ? "no more security updates from the maker" : "security updates from the maker"}. Source: ${support.link ? new URL(support.link).hostname : "endoflife.date"}`}
    >
      {support.status !== "supported" && <CalendarX2 className="h-3 w-3" />}
      {supportText(support)}
    </span>
  );
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
      {support.link && !plain ? <a href={support.link} target="_blank" rel="noopener noreferrer" className="hover:underline">{text}</a> : text}
      {support.status !== "supported" && support.extended_until && (
        <span className="text-xs text-muted-foreground" title="The vendor offers extended support, usually paid. You only get these updates if you have it.">
          Extended support until {formatDay(support.extended_until)}
        </span>
      )}
    </span>
  );
};
