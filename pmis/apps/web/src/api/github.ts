import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "./client";

/** FT-14 + PROP-GITHUB-REGION-SETTINGS: the GitHub repositories that may post webhooks, and the one region each may link tasks and records in. Settings > Alerts > GitHub. */
export interface GithubRepo {
  id: string;
  full_name: string;
  active: boolean;
  /** The one region this repository links tasks and records in; null links none. */
  region_id: number | null;
  created_at: string;
  updated_at: string;
  version: number;
  /** PR links recorded for the repository (a repository with links cannot be deleted). */
  links: number;
}
export interface GithubRepoInput {
  full_name: string;
  /** Required for a new repository; left out for an existing one it keeps the stored secret. Write-only. */
  webhook_secret?: string;
  active: boolean;
  region_id: number | null;
  reason: string;
}

const KEY = ["githubRepos"];
const BASE = "/settings/integrations/github/repos";

export const useGithubRepos = () => useQuery({ queryKey: KEY, queryFn: () => api.get<{ items: GithubRepo[] }>(BASE) });

export function useSaveGithubRepo() {
  const qc = useQueryClient();
  return useMutation<GithubRepo, ApiError, GithubRepoInput>({
    mutationFn: (body) => api.post(BASE, { body }),
    onSettled: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}

export function useDeleteGithubRepo() {
  const qc = useQueryClient();
  return useMutation<{ deleted: boolean; id: string }, ApiError, { id: string; reason: string }>({
    mutationFn: ({ id, reason }) => api.del(`${BASE}/${id}`, { body: { reason } }),
    onSettled: () => void qc.invalidateQueries({ queryKey: KEY }),
  });
}
