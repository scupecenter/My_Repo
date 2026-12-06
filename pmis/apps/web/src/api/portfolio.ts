import { useQuery } from "@tanstack/react-query";
import { api } from "./client";
import type { components } from "./schema";

type S = components["schemas"];
/** 0.15.2003 (N-133): the portfolio rollup (GET /portfolio/rollup). */
export type PortfolioRollup = S["PortfolioRollup"];
export type PortfolioProject = S["PortfolioProject"];

export const usePortfolioRollup = (enabled: boolean) =>
  useQuery({
    queryKey: ["portfolioRollup"],
    queryFn: () => api.get<PortfolioRollup>("/portfolio/rollup"),
    enabled,
  });
