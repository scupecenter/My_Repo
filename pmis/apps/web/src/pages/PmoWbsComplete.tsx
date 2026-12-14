import { ai48Client } from '@/api/ai48';
import { Ai48Surface } from '@/components/Ai48Surface';
import { AiDraftReview } from '@/components/AiDraftReview';

const client = ai48Client('wbs21');

/** WBS / workflow / launch-planning completion surface in its place, linked
 * from the WBS page (PLC-029..040, APPROVED38-26..32, AI-09.02, AI-09.04):
 * persisted hierarchical settings, scoped records and typed operations;
 * out-of-scope declared at the point of use. The AI draft review screen
 * (PLC-031) sits below it: persisted multi-step draft sessions with a
 * visual diff and Review/Approve/Reject/Undo/Publish actions. */
export function PmoWbsComplete() {
  return (
    <>
      <Ai48Surface client={client} title="WBS, workflow and launch planning" placeHref="/pmo-wbs" placeLabel="WBS" />
      <AiDraftReview client={client} />
    </>
  );
}
