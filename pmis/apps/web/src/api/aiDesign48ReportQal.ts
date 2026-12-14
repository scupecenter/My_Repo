import { useMutation, useQuery } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** ai-design48 report-qal: surface contract (items, settings, permissions, operations, out-of-scope). */
export interface Design48ReportQalSurface {
  group: string;
  items: string[];
  route: string;
  module: string;
  permissions: string[];
  settings: Record<string, unknown>;
  operations: string[];
  outOfScope: string[];
}

export const DESIGN48_REPORTQAL_ROUTE = '/ai/design48/report-qal';

export const useDesign48ReportQalSurface = () =>
  useQuery({
    queryKey: ['ai-design48-report-qal-surface'],
    queryFn: () => api.get<Design48ReportQalSurface>(`${DESIGN48_REPORTQAL_ROUTE}/surface`),
  });

export const useDesign48ReportQalRun = () =>
  useMutation<{ op: string; result: unknown }, ApiError, { op: string; body: Record<string, unknown> }>({
    mutationFn: (body) => api.post(`${DESIGN48_REPORTQAL_ROUTE}/run`, { body }),
  });
