import { useMutation, useQuery } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** ai-design48 mobile: surface contract (items, settings, permissions, operations, out-of-scope). */
export interface Design48MobileSurface {
  group: string;
  items: string[];
  route: string;
  module: string;
  permissions: string[];
  settings: Record<string, unknown>;
  operations: string[];
  outOfScope: string[];
}

export const DESIGN48_MOBILE_ROUTE = '/ai/design48/mobile';

export const useDesign48MobileSurface = () =>
  useQuery({
    queryKey: ['ai-design48-mobile-surface'],
    queryFn: () => api.get<Design48MobileSurface>(`${DESIGN48_MOBILE_ROUTE}/surface`),
  });

export const useDesign48MobileRun = () =>
  useMutation<{ op: string; result: unknown }, ApiError, { op: string; body: Record<string, unknown> }>({
    mutationFn: (body) => api.post(`${DESIGN48_MOBILE_ROUTE}/run`, { body }),
  });
