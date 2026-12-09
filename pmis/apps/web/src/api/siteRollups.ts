import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "./client";

/** Site rollup/lookup cards (migration 9534, F11): read-only figures on the site page from that site's register records. */
export interface SiteRollupEntry {
  key: string;
  register_key: string;
  label_en: string;
  label_ar: string;
  kind: "count" | "sum" | "avg" | "min" | "max" | "latest";
  field?: string;
}
export interface SiteRollupsSettings {
  entries: SiteRollupEntry[];
  max: number;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  version: number;
  can_edit: boolean;
}
export interface SiteRollupValue extends SiteRollupEntry {
  field: string | null;
  value: string | null;
}

export const useSiteRollupsSettings = () =>
  useQuery({
    queryKey: ["siteRollupsSettings"],
    queryFn: () => api.get<SiteRollupsSettings>("/settings/site-rollups"),
  });

export function useSetSiteRollups() {
  const qc = useQueryClient();
  return useMutation<
    SiteRollupsSettings,
    ApiError,
    { version: number; body: { entries: SiteRollupEntry[]; reason: string } }
  >({
    mutationFn: ({ version, body }) => api.put("/settings/site-rollups", { version, body }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["siteRollupsSettings"] });
      void qc.invalidateQueries({ queryKey: ["siteRollups"] });
    },
  });
}

export const useSiteRollups = (siteId: string | undefined) =>
  useQuery({
    queryKey: ["siteRollups", siteId],
    enabled: !!siteId,
    queryFn: () => api.get<{ entries: SiteRollupValue[] }>(`/sites/${siteId}/rollups`),
  });
