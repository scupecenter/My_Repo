import type { Plc15Client } from '@/api/plc15';
import { PersistedSurface } from './PersistedSurface';

/** Real plc15 surface in its place; the component itself is shared. */
export function Plc15Surface(props: {
  client: Plc15Client; title: string; placeHref?: string; placeLabel?: string;
}) {
  return <PersistedSurface {...props} prefix="plc15"
    exportHref={() => '/api/v1/pmo/plc-surfaces/settings/export'} />;
}
