import type { Plc28Client } from '@/api/plc28';
import { PersistedSurface } from './PersistedSurface';

/** Real plc28 surface in its place; the component itself is shared. */
export function Plc28Surface(props: {
  client: Plc28Client; title: string; placeHref?: string; placeLabel?: string;
}) {
  return <PersistedSurface {...props} prefix="plc28"
    exportHref={() => '/api/v1/pmo/plc-foundation/settings/export'} />;
}
