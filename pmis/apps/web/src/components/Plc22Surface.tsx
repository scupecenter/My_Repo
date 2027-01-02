import type { Plc22Client } from '@/api/plc22';
import { PersistedSurface } from './PersistedSurface';

/** Real plc22 surface in its place; the component itself is shared. */
export function Plc22Surface(props: {
  client: Plc22Client; title: string; placeHref?: string; placeLabel?: string;
}) {
  return <PersistedSurface {...props} prefix="plc22"
    exportHref={() => '/api/v1/pmo/plc-creation/settings/export'} />;
}
