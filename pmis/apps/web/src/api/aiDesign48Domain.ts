import { useMutation, useQuery } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** ai-design48 domain: surface contract (items, settings, permissions, operations, out-of-scope). */
export interface Design48DomainSurface {
  group: string;
  items: string[];
  route: string;
  module: string;
  permissions: string[];
  settings: Record<string, unknown>;
  operations: string[];
  outOfScope: string[];
}

export const DESIGN48_DOMAIN_ROUTE = '/ai/design48/domain';

export const useDesign48DomainSurface = () =>
  useQuery({
    queryKey: ['ai-design48-domain-surface'],
    queryFn: () => api.get<Design48DomainSurface>(`${DESIGN48_DOMAIN_ROUTE}/surface`),
  });

export const useDesign48DomainRun = () =>
  useMutation<{ op: string; result: unknown }, ApiError, { op: string; body: Record<string, unknown> }>({
    mutationFn: (body) => api.post(`${DESIGN48_DOMAIN_ROUTE}/run`, { body }),
  });
