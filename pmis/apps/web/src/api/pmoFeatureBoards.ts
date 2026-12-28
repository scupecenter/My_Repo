import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "./client";

/** PMO-01: typed hooks for every pmo-features family that previously had an
 * API and tables but no screen. One generic board hook per family; the
 * PmoControl page renders each family from its field/action config. */
export type BoardRow = Record<string, unknown> & { id?: string };
export interface BoardList { items: BoardRow[]; [key: string]: unknown }

const KEY = "pmoFeatureBoards";

function rowsOf(data: unknown): BoardRow[] {
  if (Array.isArray(data)) return data as BoardRow[];
  const d = (data ?? {}) as Record<string, unknown>;
  for (const k of ["items", "rows", "changes", "dependencies", "boards", "runs", "scenarios",
    "stakeholders", "plans", "packages", "evidence", "documents", "roadmap", "lessons",
    "comments", "grants", "forecasts", "actions", "allocations", "suggestions"]) {
    if (Array.isArray(d[k])) return d[k] as BoardRow[];
  }
  return [];
}

export const useBoardList = (family: string, path: string, enabled = true) =>
  useQuery({
    queryKey: [KEY, family],
    enabled,
    queryFn: async (): Promise<BoardList> => {
      const data = await api.get<unknown>(path);
      return { ...(typeof data === "object" && data !== null ? (data as object) : {}), items: rowsOf(data) };
    },
  });

export function useBoardAction(family: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { method: "post" | "put"; path: string; body: Record<string, unknown> }) =>
      input.method === "put"
        ? api.put(input.path, { body: input.body })
        : api.post(input.path, { body: input.body }),
    onSettled: () => qc.invalidateQueries({ queryKey: [KEY, family] }),
  });
}

/** Refs for pickers (portfolios, projects, users, documents) — never free-text UUIDs. */
export const usePmoRefs = () =>
  useQuery({
    queryKey: [KEY, "refs"],
    queryFn: () => api.get<Record<string, unknown>>("/pmo-features/refs"),
  });

export interface RefOption { id: string; label: string }
export function refOptions(refs: Record<string, unknown> | undefined, ...keys: string[]): RefOption[] {
  for (const k of keys) {
    const v = refs?.[k];
    if (Array.isArray(v)) {
      return v.flatMap((r) => {
        const row = r as Record<string, unknown>;
        const id = String(row.id ?? row.user_id ?? row.project_id ?? "");
        if (!id) return [];
        const label = String(row.name_en ?? row.name_ar ?? row.name ?? row.title ?? row.code ?? row.email ?? id);
        return [{ id, label: row.code && label !== row.code ? `${row.code} — ${label}` : label }];
      });
    }
  }
  return [];
}

/** Every BOOLS switch in PmoFeaturesSettings maps to exactly one control tab
 * (PMO-01 acceptance: a test asserts no BOOLS key lacks a route). */
export const PMO_CONTROL_TABS = [
  "changes", "dependencies", "scenarios", "capacity", "stakeholders",
  "roadmap", "lessons", "evidence", "ai", "comments", "portal", "programmes",
] as const;
export type PmoControlTab = (typeof PMO_CONTROL_TABS)[number];

export const BOOLS_TAB: Record<string, PmoControlTab> = {
  "programmes.enabled": "programmes",
  "programmes.rollup_enabled": "programmes",
  "programmes.require_sponsor_on_active": "programmes",
  "programmes.require_benefits_owner_on_close": "programmes",
  "dependencies.board_enabled": "dependencies",
  "change_control.require_ccb_decision": "changes",
  "change_control.enforcement_enabled": "changes",
  "change_control.plc_change_enabled": "changes",
  "change_control.plc_kill_switch": "changes",
  "monte_carlo.enabled": "scenarios",
  "optimization.enabled": "scenarios",
  "capacity.heatmap_enabled": "capacity",
  "ai.forecast_enabled": "ai",
  "ai.assistant_enabled": "ai",
  "stakeholders.enabled": "stakeholders",
  "audit.packages_enabled": "evidence",
  "roadmap.enabled": "roadmap",
  "lessons.mandatory_at_gate": "lessons",
  "lessons.mandatory_at_closure": "lessons",
  "lessons.auto_suggest_enabled": "lessons",
  "benefits.rollup_enabled": "programmes",
  "comments.enabled": "comments",
  "documents.controlled_enabled": "evidence",
  "portal.enabled": "portal",
};

/** Settings section that gates each tab (GET /settings/pmo-features). */
export const TAB_SETTING: Record<PmoControlTab, string[]> = {
  changes: ["change_control.require_ccb_decision", "change_control.enforcement_enabled"],
  dependencies: ["dependencies.board_enabled"],
  scenarios: ["monte_carlo.enabled", "optimization.enabled"],
  capacity: ["capacity.heatmap_enabled"],
  stakeholders: ["stakeholders.enabled"],
  roadmap: ["roadmap.enabled"],
  lessons: ["lessons.mandatory_at_gate", "lessons.mandatory_at_closure", "lessons.auto_suggest_enabled"],
  evidence: ["audit.packages_enabled", "documents.controlled_enabled"],
  ai: ["ai.forecast_enabled", "ai.assistant_enabled"],
  comments: ["comments.enabled"],
  portal: ["portal.enabled"],
  programmes: ["programmes.enabled"],
};
