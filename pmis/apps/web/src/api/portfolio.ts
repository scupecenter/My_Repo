import { useQuery } from "@tanstack/react-query";
import { api } from "./client";
import { usePollMs } from "./uiFeatures";
import type { components } from "./schema";

type S = components["schemas"];
/** 0.15.2003 (N-133): the portfolio rollup (GET /portfolio/rollup). */
type PortfolioRollup = S["PortfolioRollup"];
export type PortfolioProject = S["PortfolioProject"];

// PMO item 8: live execution re-read on the summary polling interval of the
// ui.features setting (polling.data_hub_seconds); an execution write clears
// the server cache at once, so the re-read returns the moved figure.
export const usePortfolioRollup = (enabled: boolean) => {
  const poll = usePollMs().dataHub;
  return useQuery({
    queryKey: ["portfolioRollup"],
    queryFn: () => api.get<PortfolioRollup>("/portfolio/rollup"),
    enabled,
    refetchInterval: poll,
    refetchIntervalInBackground: false,
  });
};
