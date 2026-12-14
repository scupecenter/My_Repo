import { useMutation, useQuery } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** ai-design48 automation: surface contract (items, settings, permissions, operations, out-of-scope). */
export interface Design48AutomationSurface {
  group: string;
  items: string[];
  route: string;
  module: string;
  permissions: string[];
  settings: Record<string, unknown>;
  operations: string[];
  outOfScope: string[];
}

export const DESIGN48_AUTOMATION_ROUTE = '/ai/design48/automation';

export const useDesign48AutomationSurface = () =>
  useQuery({
    queryKey: ['ai-design48-automation-surface'],
    queryFn: () => api.get<Design48AutomationSurface>(`${DESIGN48_AUTOMATION_ROUTE}/surface`),
  });

export const useDesign48AutomationRun = () =>
  useMutation<{ op: string; result: unknown }, ApiError, { op: string; body: Record<string, unknown> }>({
    mutationFn: (body) => api.post(`${DESIGN48_AUTOMATION_ROUTE}/run`, { body }),
  });
