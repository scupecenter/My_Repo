import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "./client";
import type { RagContext } from "../lib/rag";

/**
 * ENG-19 (contract 0.15.4918): Settings > RAG thresholds — the one store every red/amber/green threshold lives in
 * (GET /settings/rag-thresholds for the resolved catalogue, PUT with reason + If-Match for admins).
 */
export interface RagThresholds {
  version: number;
  items: RagContext[];
  updated_at: string | null;
  updated_by: { id: string; display_name: string; employee_id: string | null } | null;
}

export interface RagThresholdsInput {
  items: Record<string, { enabled: boolean; green: number; amber: number }>;
}

export const useRagThresholds = () =>
  useQuery({
    queryKey: ["ragThresholds"],
    queryFn: () => api.get<RagThresholds>("/settings/rag-thresholds"),
  });

export function useSetRagThresholds() {
  const qc = useQueryClient();
  return useMutation<
    RagThresholds,
    ApiError,
    { version: number; body: RagThresholdsInput & { reason: string } }
  >({
    mutationFn: ({ version, body }) =>
      api.put("/settings/rag-thresholds", { version, body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: ["ragThresholds"] }),
  });
}
