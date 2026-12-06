import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, ApiError } from "./client";
import type { components } from "./schema";

/** Per-user dashboard widgets (contract 0.15.585, migration 0717): the caller's own card order, hidden cards and layout templates. */
type S = components["schemas"];
export type UserDashboardLayouts = S["UserDashboardLayouts"];
export type UserDashboardTab = S["UserDashboardTab"];
export type UserDashboardTemplate = S["UserDashboardTemplate"];
export type UserDashboardTemplateLayouts = S["UserDashboardTemplateLayouts"];
export type WidgetTab = "pmo" | "cw" | "te";

const LAYOUT_KEY = ["my-dashboard-layout"] as const;
const NOTES_KEY = ["my-dashboard-card-notes"] as const;
const TPL_KEY = ["my-dashboard-templates"] as const;

export const useMyDashboardLayouts = () =>
  useQuery({
    queryKey: LAYOUT_KEY,
    staleTime: 60_000,
    queryFn: async () => (await api.get<UserDashboardLayouts>("/me/dashboard-layout")).tabs,
  });

export const useMyDashboardTemplates = () =>
  useQuery({
    queryKey: TPL_KEY,
    staleTime: 60_000,
    queryFn: async () => (await api.get<{ items: UserDashboardTemplate[] }>("/me/dashboard-templates")).items,
  });

export function useMyDashboardWidgetOps() {
  const qc = useQueryClient();
  const layouts = () => void qc.invalidateQueries({ queryKey: LAYOUT_KEY });
  const templates = () => void qc.invalidateQueries({ queryKey: TPL_KEY });
  return {
    save: useMutation<unknown, ApiError, { tab: WidgetTab; order: string[]; hidden: string[]; half?: string[]; sections?: Record<string, string>; version: number }>({
      mutationFn: ({ tab, ...body }) => api.put(`/me/dashboard-layout/${tab}`, { body }),
      onSettled: layouts,
    }),
    reset: useMutation<unknown, ApiError, WidgetTab>({
      mutationFn: (tab) => api.del(`/me/dashboard-layout/${tab}`),
      onSettled: layouts,
    }),
    saveTemplate: useMutation<unknown, ApiError, { name: string; layouts: UserDashboardTemplateLayouts }>({
      mutationFn: (body) => api.post("/me/dashboard-templates", { body }),
      onSettled: templates,
    }),
    applyTemplate: useMutation<unknown, ApiError, string>({
      mutationFn: (id) => api.post(`/me/dashboard-templates/${id}/apply`, { body: {} }),
      onSettled: () => { layouts(); templates(); },
    }),
    deleteTemplate: useMutation<unknown, ApiError, string>({
      mutationFn: (id) => api.del(`/me/dashboard-templates/${id}`),
      onSettled: templates,
    }),
  };
}

/** UX-13 phase 1 (contract 0.15.1400): the caller's own notes on Dashboard cards, by card code. */
export interface CardNoteRow { text: string; at: string }
export const useMyCardNotes = (enabled = true) =>
  useQuery({
    queryKey: NOTES_KEY,
    enabled,
    staleTime: 60_000,
    queryFn: async () => (await api.get<{ notes: Record<string, CardNoteRow> }>("/me/dashboard-card-notes")).notes,
  });

export function useCardNoteOps() {
  const qc = useQueryClient();
  const put = (notes: Record<string, CardNoteRow>) => qc.setQueryData(NOTES_KEY, notes);
  return {
    /** An empty text removes the note. */
    save: useMutation({
      mutationFn: (v: { card: string; text: string }) =>
        api.put<{ card: string; text: string | null; at: string | null }>(`/me/dashboard-card-notes/${encodeURIComponent(v.card)}`, { body: { text: v.text } }),
      onSuccess: (r) => {
        const cur = { ...(qc.getQueryData<Record<string, CardNoteRow>>(NOTES_KEY) ?? {}) };
        if (r.text && r.at) cur[r.card] = { text: r.text, at: r.at }; else delete cur[r.card];
        put(cur);
      },
    }),
    /** The one-time, idempotent move of the browser notes; a server note is never overwritten. */
    importNotes: useMutation({
      mutationFn: (notes: Record<string, CardNoteRow>) =>
        api.post<{ imported: number; skipped: number; notes: Record<string, CardNoteRow> }>("/me/dashboard-card-notes/import", { body: { notes } }),
      onSuccess: (r) => put(r.notes),
    }),
  };
}
