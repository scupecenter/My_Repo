import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "./client";

/** Engine unification G (contract 0.15.10900): the switches of the import, export/print and template/form engines, edited in Settings > Data > Engines. */
export interface EnginesSettings {
  import: { enabled: boolean; paste_max_rows: number; inbox_enabled: boolean };
  export: { enabled: boolean; notify_on_done: boolean; retention_days: number };
  templates: { enabled: boolean; render_preview: boolean; sanitize_html: boolean };
  version: number;
  can_edit: boolean;
}
export type EnginesSettingsInput = Omit<EnginesSettings, "version" | "can_edit">;

export const useEnginesSettings = () =>
  useQuery({ queryKey: ["enginesSettings"], queryFn: () => api.get<EnginesSettings>("/engines/settings") });

export function useSetEnginesSettings() {
  const qc = useQueryClient();
  return useMutation<EnginesSettings, ApiError, { version: number; body: EnginesSettingsInput & { reason: string } }>({
    mutationFn: ({ version, body }) => api.put("/engines/settings", { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["enginesSettings"] }); },
  });
}
