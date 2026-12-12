import { useQuery } from '@tanstack/react-query';
import { api } from './client';

/**
 * C2-7: live values on the settings group cards, impact text and "where used" (GET /settings/group-values and
 * GET /settings/:key/where-used). One aggregated call carries every card value — no call per card. A value the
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

export interface GroupCardValue { source: string; derives: string; kind: string; value: GroupValue | null }
export interface SettingImpactRow {
  key: string;
  en: string;
  ar: string;
  affects_en: string;
  affects_ar: string;
  effective_en: string;
  effective_ar: string;
  section: string;
}
export interface GroupValuesResponse { tabs: Record<string, GroupCardValue>; impacts: SettingImpactRow[] }

export const useGroupValues = (tabs?: string[]) =>
  useQuery({
    queryKey: ['settings-group-values', tabs?.join(',') ?? 'all'],
    retry: false,
    queryFn: () => api.get<GroupValuesResponse>('/settings/group-values', { query: tabs?.length ? { tabs: tabs.join(',') } : {} }),
  });

export interface WhereUsedProject { project: string; value: unknown; scope: string | null; overridden: boolean; to: string }
export interface WhereUsedResponse {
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
    queryFn: () => api.get<WhereUsedResponse>(`/settings/${encodeURIComponent(key!)}/where-used`, { query: { scope: 'portfolio' } }),
  });

/** The card line for one live value, or null when there is no value to show. */
export function formatGroupValue(t: (k: string, o?: Record<string, unknown>) => string, value: GroupValue | null): string | null {
  if (!value) return null;
  switch (value.kind) {
    case 'expiry_registers': return t('settingsLive.expiry_registers', { on: value.on, total: value.total });
    case 'retention_days': return t('settingsLive.retention_days', { days: value.security_log_days });
    case 'ui_sections': return t('settingsLive.ui_sections', { count: value.count });
    case 'registers_enabled': return t('settingsLive.registers_enabled', { count: value.count });
    case 'active_users': return t('settingsLive.active_users', { count: value.count });
    case 'settings_keys': return t('settingsLive.settings_keys', { global: value.global, scoped: value.scoped });
    case 'identity_brand': return t('settingsLive.identity_brand', { brand: value.brand });
    case 'mail_kinds': return value.enabled
      ? t('settingsLive.mail_kinds_on', { on: value.kinds_on, total: value.kinds_total })
      : t('settingsLive.mail_kinds_off');
    case 'sla_rule_sets': return t('settingsLive.sla_rule_sets', { total: value.total, published: value.published });
    case 'workflow_versions': return t('settingsLive.workflow_versions', { count: value.count });
    case 'document_types': return t('settingsLive.document_types', { total: value.total, review: value.needs_review });
    default: return null;
  }
}
