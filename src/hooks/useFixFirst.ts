import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import type { ThreatIntel } from "@/lib/fixFirst";
import { fixFirstApi } from "@/lib/fixFirstApi";

export const useFixFirst = () => {
  const { user } = useAuth();
  return useQuery({ queryKey: ["fix-first", user?.email], queryFn: () => fixFirstApi.load(), enabled: !!user?.email });
};

const NONE = new Map<string, ThreatIntel>();

/** Exploit data for the given CVEs. Labels are extra information, so a failed load just shows none. */
export const useThreatIntel = (cveIds: string[]): Map<string, ThreatIntel> => {
  const ids = [...new Set(cveIds)].sort();
  const { data } = useQuery({
    queryKey: ["threat-intel", ids.join(",")],
    queryFn: () => fixFirstApi.intelFor(ids),
    enabled: ids.length > 0,
    placeholderData: (previous) => previous,
  });
  return data ?? NONE;
};
