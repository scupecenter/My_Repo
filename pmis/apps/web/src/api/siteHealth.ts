import { useQuery } from "@tanstack/react-query";
import { api } from "./client";
import type { components } from "./schema";

/** Dashboard site health list (contract 0.15.9999): one colour per site from the shared thresholds store (Settings > RAG thresholds). */
type S = components["schemas"];
export type SiteHealthList = S["SiteHealthList"];
export type SiteHealthItem = S["SiteHealthItem"];
export type SiteHealthBand = S["SiteHealthBand"];

export const useSiteHealth = (health: SiteHealthBand | "", q: string) =>
  useQuery({
    queryKey: ["siteHealth", health, q],
    staleTime: 30_000,
    queryFn: () =>
      api.get<SiteHealthList>("/dashboard/site-health", { query: { limit: 15, ...(health ? { health } : {}), ...(q.trim() ? { q: q.trim() } : {}) } }),
  });
