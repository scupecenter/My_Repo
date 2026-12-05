import { useQuery } from '@tanstack/react-query';
import { api } from './client';
import type { EntityKind } from './entityRelated';

export interface ImpactGroup {
  group: 'register' | 'task' | 'snag' | 'document' | 'warehouse_movement';
  register_key: string | null; direction: 'to' | 'from' | null; count: number; truncated: boolean;
  items: { id: string; title: string; state: string | null; href: string | null }[];
}
export interface Impact { total: number; truncated: boolean; has_dependents: boolean; groups: ImpactGroup[] }

/** GET /entities/{kind}/{id}/impact and GET /registers/{key}/records/{id}/impact: what depends on a record (0.15.1100). Read only. */
export const useImpact = (target: { kind: EntityKind } | { registerKey: string }, id: string | null | undefined) =>
  useQuery({
    queryKey: ['impact', target, id], enabled: !!id,
    queryFn: () => api.get<Impact>('kind' in target ? `/entities/${target.kind}/${id}/impact` : `/registers/${target.registerKey}/records/${id}/impact`),
  });
