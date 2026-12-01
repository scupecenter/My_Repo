import { useQuery } from '@tanstack/react-query';
import { api } from './client';
import type { components } from './schema';

/** WH-29 (contract 0.15.1514): the read-only Automation overview of every automatic switch (System Admin or admin.settings delegate). */
export type AutomationOverview = components['schemas']['AutomationOverview'];
export type AutomationOverviewItem = AutomationOverview['items'][number];

export const useAutomationOverview = (enabled = true) =>
  useQuery({ queryKey: ['automation-overview'], enabled, staleTime: 30_000, queryFn: () => api.get<AutomationOverview>('/settings/automation-overview') });
