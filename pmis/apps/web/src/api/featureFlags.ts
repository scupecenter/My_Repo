import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./client";
import type { components } from "./schema";

/** Settings review item 25: the read-only list of feature flags (GET /settings/feature-flags). */
export type FeatureFlags = components["schemas"]["FeatureFlags"];
export type FeatureFlagItem = FeatureFlags["items"][number];

export const useFeatureFlags = () =>
  useQuery({ queryKey: ["featureFlags"], queryFn: () => api.get<FeatureFlags>("/settings/feature-flags") });

/** PUT /settings/feature-flags/{key}: switch one interface feature flag (reason and If-Match with the version of the list). */
export function useSetFeatureFlag() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: { key: string; enabled: boolean; reason: string; version: number }) =>
      api.put<FeatureFlagItem & { version: number }>(`/settings/feature-flags/${encodeURIComponent(v.key)}`, { version: v.version, body: { enabled: v.enabled, reason: v.reason } }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["featureFlags"] }); void qc.invalidateQueries({ queryKey: ["ui-features"] }); },
  });
}
