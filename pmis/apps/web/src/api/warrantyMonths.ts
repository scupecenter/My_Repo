import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "./client";
import type { components } from "./schema";

type S = components["schemas"];

/** 0.15.1366 (GR-4): the default warranty months by contractor and scope. Kept in the setting warranty.default_months. */
export type WarrantyDefaultMonths = S["WarrantyDefaultMonths"];
export type WarrantyMonthsRow = WarrantyDefaultMonths["rows"][number];
export type WarrantyMonthsLookup = S["WarrantyDefaultMonthsLookup"];

export const useWarrantyDefaultMonths = () =>
  useQuery({
    queryKey: ["warrantyDefaultMonths"],
    queryFn: () => api.get<WarrantyDefaultMonths>("/settings/warranty-default-months"),
  });

export function useSetWarrantyDefaultMonths() {
  const qc = useQueryClient();
  return useMutation<
    WarrantyDefaultMonths,
    ApiError,
    { version: number; body: { rows: WarrantyMonthsRow[]; reason: string } }
  >({
    mutationFn: ({ version, body }) =>
      api.put("/settings/warranty-default-months", { version, body }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: ["warrantyDefaultMonths"] });
    },
  });
}

/** The months the table gives a new record for this site and contractor (null = nothing to prefill). */
export const useWarrantyMonthsFor = (siteId: string | null | undefined, contractor: string | null | undefined, enabled: boolean) =>
  useQuery({
    queryKey: ["warrantyMonthsFor", siteId ?? null, contractor ?? null],
    enabled: enabled && !!siteId,
    queryFn: () =>
      api.get<WarrantyMonthsLookup>("/warranty-dlp/default-months", {
        query: { site_id: siteId as string, ...(contractor ? { contractor } : {}) },
      }),
  });
