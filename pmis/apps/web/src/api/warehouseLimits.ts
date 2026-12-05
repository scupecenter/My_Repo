import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "./client";
import type { components } from "./schema";

type S = components["schemas"];

/** 0.15.2774: the warehouse limits. The setting is `warehouse.limits`; the defaults are the numbers the code used before. */
export type WarehouseLimits = S["WarehouseLimits"];
export type WarehouseLimitsInput = S["WarehouseLimitsInput"];

export const useWarehouseLimits = () =>
  useQuery({ queryKey: ["warehouseLimits"], queryFn: () => api.get<WarehouseLimits>("/settings/warehouse-limits") });

export function useSetWarehouseLimits() {
  const qc = useQueryClient();
  return useMutation<WarehouseLimits, ApiError, { version: number; body: WarehouseLimitsInput & { reason: string } }>({
    mutationFn: ({ version, body }) => api.put("/settings/warehouse-limits", { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["warehouseLimits"] }); },
  });
}
