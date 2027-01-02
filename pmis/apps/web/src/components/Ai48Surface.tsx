import type { Ai48Client } from '@/api/ai48';
import { PersistedSurface } from './PersistedSurface';

/** Real ai-design48 surface in its place; the component itself is shared. */
export function Ai48Surface(props: {
  client: Ai48Client; title: string; placeHref?: string; placeLabel?: string;
}) {
  return <PersistedSurface {...props} prefix="ai48"
    exportHref={(group) => `/api/v1/ai/design48/${group}/settings/export`} />;
}
