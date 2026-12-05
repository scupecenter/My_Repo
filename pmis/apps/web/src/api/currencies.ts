import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { api, type ApiError } from "./client";
import type { components } from "./schema";
import { setCurrencies } from "@/lib/money";

/** 0.15.2775 (settings review item 19, stage 1): the currencies and the base currency, the setting `org.currencies`. Display only. */
export type Currencies = components["schemas"]["Currencies"];
export type CurrenciesInput = components["schemas"]["CurrenciesInput"];

export const useCurrencies = (enabled = true) =>
  useQuery({ queryKey: ["currencies"], queryFn: () => api.get<Currencies>("/settings/currencies"), enabled, staleTime: 5 * 60_000 });

/** Keeps fmtMoney on the organisation currencies: call once in the signed-in shell. */
export function useSyncCurrencies(enabled: boolean): void {
  const q = useCurrencies(enabled);
  const d = q.data;
  setCurrencies(d);
  useEffect(() => { setCurrencies(d); }, [d]);
}

export function useSetCurrencies() {
  const qc = useQueryClient();
  return useMutation<Currencies, ApiError, { version: number; body: CurrenciesInput & { reason: string } }>({
    mutationFn: ({ version, body }) => api.put("/settings/currencies", { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["currencies"] }); },
  });
}
