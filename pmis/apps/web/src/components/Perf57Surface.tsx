import type { Perf57Client } from '@/api/perf57';
import { PersistedSurface } from './PersistedSurface';

/**
 * Real perf57 measurement surface (PERF-05/PERF-07) in its place inside
 * Settings > Data > API performance; the component itself is shared.
 */
export function Perf57Surface(props: {
  client: Perf57Client; title: string; placeHref?: string; placeLabel?: string;
}) {
  return <PersistedSurface {...props} prefix="perf57"
    exportHref={() => '/api/v1/pmo/settings/perf57/settings/export'} />;
}
