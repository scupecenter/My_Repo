import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./client";
import type { components } from "./schema";

/** Settings editable-values audit (migration 3990): the eight non-security seeded settings that had no editor before. */
export type GapSettings = components["schemas"]["GapSettings"];

export const useGapSettings = () =>
  useQuery({ queryKey: ["gapSettings"], queryFn: () => api.get<GapSettings>("/settings/gap-settings") });

/** One PUT per card of Settings > Data > Other settings. `version` is the If-Match of the two versioned cards (approval digest, trip). */
export function useGapPut() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { slug: string; body: Record<string, unknown>; version?: number }) =>
      api.put<GapSettings>(`/settings/gap-settings/${v.slug}`, { ...(v.version !== undefined ? { version: v.version } : {}), body: v.body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["gapSettings"] }); },
  });
}
