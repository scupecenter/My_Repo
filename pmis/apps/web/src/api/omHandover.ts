import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "./client";

/** G-11 (migration 3330): the derived O&M handover state of Readiness & Handover (off by default). */
export type OmHandover = {
  enabled: boolean;
  version: number;
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
};

export const useOmHandover = () => useQuery({ queryKey: ["omHandover"], queryFn: () => api.get<OmHandover>("/settings/om-handover") });

export function useSetOmHandover() {
  const qc = useQueryClient();
  return useMutation<OmHandover, ApiError, { version: number; body: { enabled: boolean; reason: string } }>({
    mutationFn: ({ version, body }) => api.put("/settings/om-handover", { version, body }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["omHandover"] });
      void qc.invalidateQueries({ queryKey: ["registers"] });
    },
  });
}
