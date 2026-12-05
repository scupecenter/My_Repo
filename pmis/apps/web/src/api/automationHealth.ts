import { useQuery } from '@tanstack/react-query';
import { api } from './client';

/** Contract 0.15.1762 (S4): GET /settings/automation-health. Read only, System Admin. The enforce switch of a link is the one of the link catalogue (registerLinks.ts). */
export type AutomationLink = {
  register_key: string; field_code: string; target_register: string; rows: number; with_value: number; orphan_rows: number; empty_rows: number;
  voided_rows: number; enforce: boolean; clean: boolean;
  orphans: { record_id: string; entity_id: string; site_id: string | null; value: string }[];
  empties: { record_id: string; entity_id: string; site_id: string | null }[];
};
export type AutomationRuleStatus = 'ok' | 'disabled' | 'link_missing' | 'field_missing' | 'never_copies';
export type AutomationRule = { register_key: string; field: string; from_field: string; to_field: string; enabled?: boolean; status: AutomationRuleStatus; pending_rows: number };
export type AutomationHealth = {
  links: AutomationLink[]; rules: AutomationRule[];
  summary: { links: number; orphan_rows: number; empty_rows: number; rules: number; rules_attention: number; enforced: number };
};
export const useAutomationHealth = () => useQuery({ queryKey: ['automation-health'], retry: false, queryFn: () => api.get<AutomationHealth>('/settings/automation-health') });
