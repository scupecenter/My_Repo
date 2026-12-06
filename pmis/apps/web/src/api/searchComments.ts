import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "./client";
import type { components } from "./schema";

/** 0.15.1445 (ENG-3): include comments in the global search. Kept in the setting search.include_comments. */
export type SearchComments = components["schemas"]["SearchComments"];
export const useSearchComments = () =>
  useQuery({
    queryKey: ["searchComments"],
    queryFn: () => api.get<SearchComments>("/settings/documents/search-comments"),
  });
export function useSetSearchComments() {
  const qc = useQueryClient();
  return useMutation<SearchComments, ApiError, { version: number; body: { enabled: boolean; reason: string } }>({
    mutationFn: ({ version, body }) => api.put("/settings/documents/search-comments", { version, body }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["searchComments"] }),
  });
}
