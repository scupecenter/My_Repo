import { ai48Client } from '@/api/ai48';
import { Ai48Surface } from '@/components/Ai48Surface';

const client = ai48Client('wbs21');

/** WBS / workflow / launch-planning completion surface in its place, linked
 * from the WBS page (PLC-029..040, APPROVED38-26..32, AI-09.02, AI-09.04):
 * persisted hierarchical settings, scoped records and typed operations;
 * out-of-scope declared at the point of use. */
export function PmoWbsComplete() {
  return (
    <Ai48Surface client={client} title="WBS, workflow and launch planning" placeHref="/pmo-wbs" placeLabel="WBS" />
  );
}
