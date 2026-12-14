import { useMutation, useQuery } from '@tanstack/react-query';
import { api, type ApiError } from './client';

/** ai-design48 connect: surface contract (items, settings, permissions, operations, out-of-scope). */
export interface Design48ConnectSurface {
  group: string;
  items: string[];
  route: string;
  module: string;
  permissions: string[];
  settings: Record<string, unknown>;
  operations: string[];
  outOfScope: string[];
}

export const DESIGN48_CONNECT_ROUTE = '/ai/design48/connect';

export const useDesign48ConnectSurface = () =>
  useQuery({
    queryKey: ['ai-design48-connect-surface'],
    queryFn: () => api.get<Design48ConnectSurface>(`${DESIGN48_CONNECT_ROUTE}/surface`),
  });

export const useDesign48ConnectRun = () =>
  useMutation<{ op: string; result: unknown }, ApiError, { op: string; body: Record<string, unknown> }>({
    mutationFn: (body) => api.post(`${DESIGN48_CONNECT_ROUTE}/run`, { body }),
  });
