import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "./client";
import type { components } from "./schema";

/** 0.15.4074 (settings review SET-PROP-8): the default sort of the register record lists, the setting `registers.default_sort`. */
export type RegisterDefaultSort = components["schemas"]["RegisterDefaultSort"];

const QUERY_KEY = ["register-default-sort"] as const;

/** The whole setting (the Settings card: the sort, the version for If-Match, the last change). The lists need no call of their own: the server orders them. */
export const useRegisterDefaultSortSetting = (enabled = true) =>
  useQuery({ queryKey: QUERY_KEY, queryFn: () => api.get<RegisterDefaultSort>("/settings/register-default-sort"), enabled, staleTime: 5 * 60_000 });

export function useSetRegisterDefaultSort() {
  const qc = useQueryClient();
  return useMutation<RegisterDefaultSort, ApiError, { version: number; body: { sort: RegisterDefaultSort["sort"]; reason: string } }>({
    mutationFn: ({ version, body }) => api.put("/settings/register-default-sort", { version, body }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: QUERY_KEY });
      // the record lists refetch so the new order applies at once
      void qc.invalidateQueries({ queryKey: ["register-records"] });
    },
  });
}
