import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { api, type ApiError } from "./client";
import type { components } from "./schema";
import { setOrgCurrency } from "@/lib/orgCurrency";

/** 0.15.2779 (settings deep review item 19): the organisation currency, the setting `org.currency`. */
export type OrgCurrency = components["schemas"]["OrgCurrency"];

export const useOrgCurrency = (enabled = true) =>
  useQuery({ queryKey: ["orgCurrency"], queryFn: () => api.get<OrgCurrency>("/settings/org-currency"), enabled, staleTime: 5 * 60_000 });

/** Keeps the money formatter on the organisation currency: call once in the signed-in shell. */
export function useSyncOrgCurrency(enabled: boolean): void {
  const q = useOrgCurrency(enabled);
  const code = q.data?.code;
  const pos = q.data?.symbol_position;
  setOrgCurrency(code, pos);
  useEffect(() => { setOrgCurrency(code, pos); }, [code, pos]);
}

export function useSetOrgCurrency() {
  const qc = useQueryClient();
  return useMutation<OrgCurrency, ApiError, { version: number; body: { code: string; symbol_position: "locale" | "before" | "after"; reason: string } }>({
    mutationFn: ({ version, body }) => api.put("/settings/org-currency", { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["orgCurrency"] }); },
  });
}
