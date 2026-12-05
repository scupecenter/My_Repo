import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "./client";
import type { components } from "./schema";

type S = components["schemas"];

/** 0.15.8064 (G-16): warehouse stock follows the site handover. Derived and read only; the setting is off by default. */
export type HandoverCloseState = S["HandoverCloseState"];
export type HandoverCloseInput = S["HandoverCloseInput"];
export type HandoverClosing = S["HandoverClosing"];
export type HandoverCloseItem = HandoverClosing["items"][number];

export const useHandoverCloseState = () => useQuery({ queryKey: ["handoverClose"], queryFn: () => api.get<HandoverCloseState>("/settings/warehouse-handover-close") });
export function useSetHandoverClose() {
  const qc = useQueryClient();
  return useMutation<HandoverCloseState, ApiError, { version: number } & HandoverCloseInput>({
    mutationFn: ({ version, ...body }) => api.put("/settings/warehouse-handover-close", { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["handoverClose"] }); void qc.invalidateQueries({ queryKey: ["handoverClosing"] }); },
  });
}
export const useHandoverClosing = (siteId?: string) =>
  useQuery({ queryKey: ["handoverClosing", siteId ?? "all"], queryFn: () => api.get<HandoverClosing>("/warehouse/handover-close", { query: siteId ? { site_id: siteId } : {} }), retry: false });
