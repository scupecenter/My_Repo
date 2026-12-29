import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type ApiError } from "./client";

/** Packages 11/32/52: GitHub (incl. Release publishing), GitLab, Bitbucket repositories. OFF by default; secrets sealed server-side, never returned. */
export type RepoProvider = "github" | "gitlab" | "bitbucket";
export interface RepoRow {
  id: string; provider: RepoProvider; full_name: string; active: boolean;
  region_id: number | null; has_api_token: boolean;
  field_mapping: Record<string, string>; conflict_policy: string; sync_direction: string;
  last_sync_at: string | null; last_sync_status: string | null;
  last_test_status: string | null; last_test_at: string | null;
  links: number; conflicts: number; dead_letters: number;
}
interface RepoSaveInput {
  provider: RepoProvider; full_name: string; webhook_secret: string;
  api_token?: string; clear_api_token?: boolean; active: boolean;
  field_mapping: Record<string, string>; conflict_policy: string;
  sync_direction: string; region_id?: number | null; reason: string;
}
const KEY = ["repoProviders"];
export const useRepoProviders = () =>
  useQuery({ queryKey: KEY, queryFn: () => api.get<{ items: RepoRow[] }>("/settings/integrations/github/repos") });

function useRepoMutation<T, V>(fn: (v: V) => Promise<T>) {
  const qc = useQueryClient();
  return useMutation<T, ApiError, V>({
    mutationFn: fn,
    onSettled: () => { void qc.invalidateQueries({ queryKey: KEY }); },
  });
}
export const useSaveRepoProvider = () =>
  useRepoMutation((body: RepoSaveInput) => api.post<RepoRow>("/settings/integrations/github/repos", { body }));
export const useDeleteRepoProvider = () =>
  useRepoMutation((v: { id: string; reason: string }) =>
    api.del(`/settings/integrations/github/repos/${v.id}`, { body: { reason: v.reason } }));
export const useTestRepoProvider = () =>
  useRepoMutation((v: { id: string; reason: string }) =>
    api.post<{ ok: boolean; detail: string }>(`/settings/integrations/github/repos/${v.id}/test`, { body: { reason: v.reason } }));
export const useSyncRepoProvider = () =>
  useRepoMutation((v: { id: string; reason: string }) =>
    api.post<{ ok: boolean; pulled: number; applied: number; conflicts: number; skipped: number }>(
      `/settings/integrations/github/repos/${v.id}/sync`, { body: { reason: v.reason } }));
export const usePublishRelease = () =>
  useRepoMutation((v: { id: string; tag: string; name: string; notes: string; prerelease: boolean; reason: string }) =>
    api.post<{ ok: boolean; alreadyExists: boolean }>(`/settings/integrations/github/repos/${v.id}/release`,
      { body: { tag: v.tag, name: v.name, notes: v.notes, prerelease: v.prerelease, reason: v.reason } }));
export const useCommentRepoProvider = () =>
  useRepoMutation((v: { id: string; external_id: string; text: string; reason: string }) =>
    api.post<{ ok: boolean; duplicate?: boolean }>(`/settings/integrations/github/repos/${v.id}/comment`,
      { body: { external_id: v.external_id, text: v.text, reason: v.reason } }));
export const useRepoDeadLetters = (id: string | null) =>
  useQuery({
    enabled: !!id, queryKey: [...KEY, "dead", id],
    queryFn: () => api.get<{ items: { delivery_id: string; event: string; note: string; attempts: number; dead_at: string | null }[] }>(
      `/settings/integrations/github/repos/${id}/dead-letters`),
  });
export const useRequeueDeadLetter = () =>
  useRepoMutation((v: { id: string; delivery_id: string; reason: string }) =>
    api.post(`/settings/integrations/github/repos/${v.id}/dead-letters/requeue`,
      { body: { delivery_id: v.delivery_id, reason: v.reason } }));

/** One linked pull/merge request or issue (GET /integrations/github/links). */
export interface RepoLink {
  id: string; provider: RepoProvider; repo_full_name: string;
  external_kind: "pull_request" | "issue"; pr_number: number; pr_title: string;
  pr_url: string; state: "open" | "closed" | "merged";
  ci_status: "pending" | "success" | "failure" | "unknown";
  external_state: string | null; sync_status: "applied" | "conflict" | "skipped";
  task_id: string | null; record_register: string | null; record_id: string | null;
  first_seen_at: string; last_seen_at: string;
}
/** The links of one task or register record, scope-checked server-side. */
export const useRepoLinks = (q: { task_id: string } | { register: string; record_id: string } | null) =>
  useQuery({
    enabled: !!q,
    queryKey: [...KEY, "links", q],
    queryFn: () => api.get<{ items: RepoLink[] }>("/integrations/github/links", { query: q ?? {} }),
  });
