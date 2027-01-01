import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import { supportApi } from "@/lib/support";

// Support labels are extra information: until they are loaded, or if that fails, the pages show none.

/** Support status of the user's products. `versions` is part of the key, so an edited product is looked up again. */
export const useTechStackSupport = (versions = "") => {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["support", "tech-stack", user?.email, versions],
    queryFn: supportApi.techStack,
    enabled: !!user?.email,
    placeholderData: (previous) => previous,
  });
};

export const useAssetOsSupport = () => useQuery({ queryKey: ["support", "asset-os"], queryFn: supportApi.assetOs });

export const useAssetSoftwareSupport = (agentId: string) =>
  useQuery({ queryKey: ["support", "asset-software", agentId], queryFn: () => supportApi.assetSoftware(agentId), enabled: !!agentId });
