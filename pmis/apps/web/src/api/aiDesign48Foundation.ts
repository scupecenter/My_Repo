import { useMutation, useQuery } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** ai-design48 foundation: surface contract (items, settings, permissions, operations, out-of-scope). */
export interface Design48FoundationSurface {
  group: string;
  items: string[];
  route: string;
  module: string;
  permissions: string[];
  settings: Record<string, unknown>;
  operations: string[];
  outOfScope: string[];
}

export const DESIGN48_FOUNDATION_ROUTE = '/ai/design48/foundation';

export const useDesign48FoundationSurface = () =>
  useQuery({
    queryKey: ['ai-design48-foundation-surface'],
    queryFn: () => api.get<Design48FoundationSurface>(`${DESIGN48_FOUNDATION_ROUTE}/surface`),
  });

export const useDesign48FoundationRun = () =>
  useMutation<{ op: string; result: unknown }, ApiError, { op: string; body: Record<string, unknown> }>({
    mutationFn: (body) => api.post(`${DESIGN48_FOUNDATION_ROUTE}/run`, { body }),
  });
