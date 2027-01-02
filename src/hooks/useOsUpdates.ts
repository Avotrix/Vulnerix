import { useQuery } from "@tanstack/react-query";
import { osUpdatesApi } from "@/lib/osUpdates";

// Extra information, like the support labels: until it is loaded, or if that fails, the pages show none.
export const useOsUpdates = () => useQuery({ queryKey: ["os-updates"], queryFn: osUpdatesApi.all });

export const useMissingOsCves = (agentId: string, enabled: boolean) =>
  useQuery({ queryKey: ["os-updates", "cves", agentId], queryFn: () => osUpdatesApi.missingCves(agentId), enabled });
