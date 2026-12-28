import { useQuery } from '@tanstack/react-query';
import { api } from './client';

export type EntityKind = 'site' | 'company' | 'task' | 'snag' | 'document' | 'warehouse_item' | 'asset' | 'warehouse_serial' | 'om_ticket' | 'pm_plan' | 'contract' | 'portfolio' | 'programme' | 'handover_batch' | 'meeting';
export interface EntityRelatedGroup {
  group: 'register' | 'task' | 'snag' | 'document' | 'warehouse_movement' | 'daily_plan';
  register_key: string | null;
  count: number;
  truncated: boolean;
  items: { id: string; title: string; state: string | null; href: string | null }[];
}

/** GET /entities/{kind}/{id}/related: the records linked to a site, company, task, snag, document or warehouse item (0.15.904). */
export const useEntityRelated = (kind: EntityKind, id: string | null | undefined) =>
  useQuery({
    queryKey: ['entity-related', kind, id], enabled: !!id,
    queryFn: () => api.get<{ groups: EntityRelatedGroup[] }>(`/entities/${kind}/${id}/related`).then((r) => r.groups),
  });

interface EntityImpact {
  kind: string; id: string; depth: number; truncated: boolean; registers: string[];
  paths: { depth: number; nodes: { key: string; kind: string; id: string; title: string; register_key: string | null; href: string | null }[] }[];
  link_triggers: { id: string; register_key: string; field_code: string; target_register: string; source_field: string; target_field: string; enabled: boolean }[];
  automation_flows: { id: string; code: string; enabled: boolean; trigger_register_key: string | null; action_types: string[] }[];
  cross_control: {
    baseline: { title: string }[]; risk: { title: string }[]; allocation: { title: string }[]; change: { title: string }[];
    sources: Record<'baseline' | 'risk' | 'allocation', { state: 'present' | 'missing'; nodes: { title: string }[] }>;
    missing_sources: ('baseline' | 'risk' | 'allocation')[];
    counts: { baseline: number; risk: number; allocation: number; change: number; total: number };
    complete: boolean; truncated: boolean;
    approval_required: boolean; summary: string;
  };
  trace: { step: number; kind: string; register_key: string | null; field: string | null; value: string | null; ref_id: string | null; detail: string }[];
}
/** GET /entities/{kind}/{id}/impact: paths, affected triggers/flows and value trace before editing. */
export const useEntityImpact = (kind: EntityKind, id: string | null | undefined, depth: number, field: string, value: string, enabled: boolean) =>
  useQuery({
    queryKey: ['entity-impact', kind, id, depth, field, value], enabled: !!id && enabled,
    queryFn: () => api.get<EntityImpact>(`/entities/${kind}/${id}/impact?depth=${depth}${field && value ? `&field=${encodeURIComponent(field)}&value=${encodeURIComponent(value)}` : ''}`),
  });

export interface EntityGraphEdge {
  link_type: string; name_en: string | null; name_ar: string | null;
  direction: 'out' | 'in'; from_kind: string; from_id: string; to_kind: string; to_id: string;
}
export interface EntityGraph { kind: string; id: string; known: boolean; present: boolean; edges: EntityGraphEdge[] }
/** GET /entities/{kind}/{id}/graph (REL-17): typed links of any catalogue kind. */
export const useEntityGraph = (kind: EntityKind, id: string | null | undefined) =>
  useQuery({
    queryKey: ['entity-graph', kind, id], enabled: !!id,
    queryFn: () => api.get<EntityGraph>(`/entities/${kind}/${id}/graph`),
  });
/** GET /entities/engine/parity (REL-25): family-vs-union row parity. */
export const useEngineParity = () =>
  useQuery({ queryKey: ['engine-parity'], queryFn: () => api.get<Record<string, unknown>>('/entities/engine/parity') });

/** GET /entities/asset/{id}/detail (REL-17, 12939). */
export const useAssetDetail = (id: string | null | undefined) =>
  useQuery({ queryKey: ['asset-detail', id], enabled: !!id,
    queryFn: () => api.get<Record<string, unknown>>(`/entities/asset/${id}/detail`) });
/** GET /entities/delete-impact (REL-20, 12939): preview counts only. */
export const fetchDeleteImpact = (table: string, id: string) =>
  api.get<Record<string, unknown>>('/entities/delete-impact', { query: { table, id } });
/** POST /entities/engine/merge-step (REL-25, 12939): admin copy step. */
export const mergeEngineFamily = (family: string, reason: string) =>
  api.post<Record<string, unknown>>('/entities/engine/merge-step', { body: { family, reason } });
