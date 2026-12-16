import { ai48Client } from '@/api/ai48';
import { Ai48Surface } from '@/components/Ai48Surface';

const client = ai48Client('governance52');

/** AI governance, QC, monitoring, system services, security and surfaces (52 items): persisted surface in its place. */
export function AiGovernance52() {
  return <Ai48Surface client={client} title="AI governance, quality, monitoring, security and surfaces" placeHref="/settings" placeLabel="Settings" />;
}
