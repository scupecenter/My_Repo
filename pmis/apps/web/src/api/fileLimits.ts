import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "./client";
import type { components } from "./schema";

type S = components["schemas"];

/** 0.15.2771 (settings review item 5): the files and exports limits. The setting is `files.limits`; the defaults are the numbers the code used before. */
export type FileLimits = S["FileLimits"];
export type FileLimitsInput = S["FileLimitsInput"];

export const useFileLimits = () =>
  useQuery({ queryKey: ["fileLimits"], queryFn: () => api.get<FileLimits>("/settings/file-limits") });

export function useSetFileLimits() {
  const qc = useQueryClient();
  return useMutation<FileLimits, ApiError, { version: number; body: FileLimitsInput & { reason: string } }>({
    mutationFn: ({ version, body }) => api.put("/settings/file-limits", { version, body }),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ["fileLimits"] }); },
  });
}
