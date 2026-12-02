import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "./client";
import type { components } from "./schema";

/** 0.15.4070 (settings review SET-DEEP-21): the page size of the register record lists, the setting `registers.page_size`. */
export type RegisterPageSize = components["schemas"]["RegisterPageSize"];

const QUERY_KEY = ["register-page-size"] as const;
const query = (enabled: boolean) => ({
  queryKey: QUERY_KEY,
  queryFn: () => api.get<RegisterPageSize>("/settings/register-page-size"),
  enabled,
  staleTime: 5 * 60_000,
});

/** The whole setting (the Settings card: the size, the version for If-Match, the last change). */
export const useRegisterPageSizeSetting = (enabled = true) => useQuery(query(enabled));

/** The rows a page of every register record list (100 until the setting loads, and when it was never saved). */
export const useRegisterPageSize = (enabled = true) =>
  useQuery({ ...query(enabled), select: (d) => d.page_size });

export function useSetRegisterPageSize() {
  const qc = useQueryClient();
  return useMutation<RegisterPageSize, ApiError, { version: number; body: { page_size: number; reason: string } }>({
    mutationFn: ({ version, body }) => api.put("/settings/register-page-size", { version, body }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: QUERY_KEY });
      // the lists that page with the size refetch so the new page size applies at once
      void qc.invalidateQueries({ queryKey: ["register-records"] });
      void qc.invalidateQueries({ queryKey: ["handover-open-quality"] });
      void qc.invalidateQueries({ queryKey: ["site-pending-changes"] });
    },
  });
}
