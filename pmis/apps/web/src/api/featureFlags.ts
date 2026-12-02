import { useQuery } from "@tanstack/react-query";
import { api } from "./client";
import type { components } from "./schema";

/** Settings review item 25: the read-only list of feature flags (GET /settings/feature-flags). */
export type FeatureFlags = components["schemas"]["FeatureFlags"];
export type FeatureFlagItem = FeatureFlags["items"][number];

export const useFeatureFlags = () =>
  useQuery({ queryKey: ["featureFlags"], queryFn: () => api.get<FeatureFlags>("/settings/feature-flags") });
