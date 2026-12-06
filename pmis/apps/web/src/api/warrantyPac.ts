import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "./client";
import type { components } from "./schema";

type S = components["schemas"];

/** 0.15.3610 (G-13): the warranty counter starts on the PAC date. Derived and read only; the setting is off by default. */
export type WarrantyPacState = S["WarrantyPacState"];
export type WarrantyPacInput = S["WarrantyPacInput"];
export type WarrantyPacCounters = S["WarrantyPacCounters"];
export type WarrantyPacItem = WarrantyPacCounters["items"][number];

export const useWarrantyPacState = () => useQuery({ queryKey: ["warrantyPac"], queryFn: () => api.get<WarrantyPacState>("/settings/warranty-pac-auto") });
export function useSetWarrantyPacAuto() {
  const qc = useQueryClient();
  return useMutation<WarrantyPacState, ApiError, { version: number } & WarrantyPacInput>({
    mutationFn: ({ version, ...body }) => api.put("/settings/warranty-pac-auto", { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["warrantyPac"] }); void qc.invalidateQueries({ queryKey: ["warrantyPacCounters"] }); },
  });
}
export const useWarrantyPacCounters = (siteId: string) =>
  useQuery({ queryKey: ["warrantyPacCounters", siteId], queryFn: () => api.get<WarrantyPacCounters>("/warranty-dlp/pac-counters", { query: { site_id: siteId } }), retry: false });
