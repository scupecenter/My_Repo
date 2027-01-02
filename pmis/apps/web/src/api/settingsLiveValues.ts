import { useQuery } from '@tanstack/react-query';
import type { TFunction } from 'i18next';
import { api } from './client';

/**
 * C2-7: live values on the settings group cards, impact text and "where used" (GET /settings/group-values and
 * GET /settings/where-used/:key). One aggregated call carries every card value — no call per card. A value the
 * caller may not see is null, and the card shows no value line (a dash, never another number).
 */
export type GroupValue =
  | { kind: 'expiry_registers'; on: number; total: number }
  | { kind: 'retention_days'; security_log_days: number; system_log_days: number | null }
  | { kind: 'ui_sections'; count: number }
  | { kind: 'registers_enabled'; count: number }
  | { kind: 'active_users'; count: number }
  | { kind: 'settings_keys'; global: number; scoped: number }
  | { kind: 'identity_brand'; brand: string }
  | { kind: 'mail_kinds'; enabled: boolean; kinds_on: number; kinds_total: number }
  | { kind: 'sla_rule_sets'; total: number; published: number }
  | { kind: 'workflow_versions'; count: number }
  | { kind: 'document_types'; total: number; needs_review: number };

interface GroupCardValue { source: string; derives: string; kind: string; value: GroupValue | null }
interface SettingImpactRow {
  key: string;
  en: string;
  ar: string;
  affects_en: string;
  affects_ar: string;
  effective_en: string;
  effective_ar: string;
  section: string;
}
interface GroupValuesResponse { tabs: Record<string, GroupCardValue>; impacts: SettingImpactRow[] }

export const useGroupValues = (tabs?: string[]) =>
  useQuery({
    queryKey: ['settings-group-values', tabs?.join(',') ?? 'all'],
    retry: false,
    queryFn: () => api.get<GroupValuesResponse>('/settings/group-values', { query: tabs?.length ? { tabs: tabs.join(',') } : {} }),
  });

interface WhereUsedProject { project: string; value: unknown; scope: string | null; overridden: boolean; to: string }
interface WhereUsedResponse {
  key: string;
  scope: string;
  effective: { value: unknown; scope: string | null } | null;
  impact: SettingImpactRow | null;
  projects: { total: number; limit: number; offset: number; items: WhereUsedProject[] };
  gates: { key: string; en: string; ar: string }[];
  projects_note: { en: string; ar: string } | null;
}

export const useSettingWhereUsed = (key: string | null) =>
  useQuery({
    queryKey: ['settings-where-used', key],
    enabled: !!key,
    retry: false,
    queryFn: () => api.get<WhereUsedResponse>(`/settings/where-used/${encodeURIComponent(key!)}`, { query: { scope: 'portfolio' } }),
  });

/** The card line for one live value, or null when there is no value to show. */
export function formatGroupValue(t: TFunction | ((k: string, o?: Record<string, string | number>) => string), value: GroupValue | null): string | null {
  if (!value) return null;
  const tr = t as (k: string, o?: Record<string, string | number>) => string;
  switch (value.kind) {
    case 'expiry_registers': return tr('settingsLive.expiry_registers', { on: value.on, total: value.total });
    case 'retention_days': return tr('settingsLive.retention_days', { days: value.security_log_days });
    case 'ui_sections': return tr('settingsLive.ui_sections', { count: value.count });
    case 'registers_enabled': return tr('settingsLive.registers_enabled', { count: value.count });
    case 'active_users': return tr('settingsLive.active_users', { count: value.count });
    case 'settings_keys': return tr('settingsLive.settings_keys', { global: value.global, scoped: value.scoped });
    case 'identity_brand': return tr('settingsLive.identity_brand', { brand: value.brand });
    case 'mail_kinds': return value.enabled
      ? tr('settingsLive.mail_kinds_on', { on: value.kinds_on, total: value.kinds_total })
      : tr('settingsLive.mail_kinds_off');
    case 'sla_rule_sets': return tr('settingsLive.sla_rule_sets', { total: value.total, published: value.published });
    case 'workflow_versions': return tr('settingsLive.workflow_versions', { count: value.count });
    case 'document_types': return tr('settingsLive.document_types', { total: value.total, review: value.needs_review });
    default: return null;
  }
}
