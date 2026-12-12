import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "./client";

/** ENG-26 (migration 3090): the shared widget and KPI registry, and its Settings switch (off by default). */
export type WidgetKind = "card" | "kpi" | "tile" | "custom" | "hub_widget";
export type WidgetSurface = "dashboard" | "data_hub" | "finance_hub";

export interface WidgetEntry {
  code: string;
  kind: WidgetKind;
  surface: WidgetSurface;
  label_en: string;
  label_ar?: string | null;
  /** the register a custom widget or a tile reads, when it reads one */
  register_key?: string | null;
  /** KPI/tile only: the key of the metric in the one metrics dictionary; null for presentation widgets */
  metric_key?: string | null;
  unit?: string | null;
  defined_in: string;
}

export type WidgetRegistry = {
  enabled: boolean;
  version: number;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
  entries: WidgetEntry[];
};

export const useWidgetRegistry = () =>
  useQuery({ queryKey: ["widgetRegistry"], staleTime: 60_000, queryFn: () => api.get<WidgetRegistry>("/widget-registry") });

export function useSetWidgetRegistry() {
  const qc = useQueryClient();
  return useMutation<unknown, ApiError, { version: number; body: { enabled: boolean; reason: string } }>({
    mutationFn: ({ version, body }) => api.put("/settings/widget-registry", { version, body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["widgetRegistry"] }),
  });
}
