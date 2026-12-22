import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "./client";
import type { components } from "./schema";

/** Dashboard site health: the list colour is the thresholds store (contract 0.15.9999); the detail factors and weights are the score reading (0.15.0884, migration 0884). */
type S = components["schemas"];
export type SiteHealthList = S["SiteHealthList"];
export type SiteHealthItem = S["SiteHealthItem"];
export type SiteHealthDetail = S["SiteHealthDetail"];
export type SiteHealthWeights = S["SiteHealthWeights"];
export type SiteHealthBand = S["SiteHealthBand"];

export const useSiteHealth = (health: SiteHealthBand | "", q: string, regionId = "") =>
  useQuery({
    queryKey: ["siteHealth", health, q, regionId],
    staleTime: 30_000,
    queryFn: () =>
      api.get<SiteHealthList>("/dashboard/site-health", { query: { limit: 15, ...(health ? { health } : {}), ...(regionId ? { region_id: regionId } : {}), ...(q.trim() ? { q: q.trim() } : {}) } }),
  });

export const useSiteHealthDetail = (siteId: string | null) =>
  useQuery({
    queryKey: ["siteHealthDetail", siteId],
    enabled: !!siteId,
    queryFn: () => api.get<SiteHealthDetail>(`/dashboard/site-health/${siteId}`),
  });

export const useSiteHealthWeights = () =>
  useQuery({
    queryKey: ["siteHealthWeights"],
    queryFn: () => api.get<SiteHealthWeights>("/settings/dashboard/site-health-weights"),
  });

export function useSetSiteHealthWeights() {
  const qc = useQueryClient();
  return useMutation<
    SiteHealthWeights,
    ApiError,
    { version: number; body: { tasks: number; docs: number; snags: number; delay: number; reason: string } }
  >({
    mutationFn: ({ version, body }) => api.put("/settings/dashboard/site-health-weights", { version, body }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["siteHealthWeights"] });
      void qc.invalidateQueries({ queryKey: ["siteHealth"] });
      void qc.invalidateQueries({ queryKey: ["siteHealthDetail"] });
    },
  });
}
