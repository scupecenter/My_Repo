import { ai48Client } from '@/api/ai48';
import { Ai48Surface } from '@/components/Ai48Surface';

const client = ai48Client('ask29');

/** Ask writing/dialogue/integration surface in its place (PLATREV-08, AI-11.02,
 * AI-13 writing, ASK-01..12, INT-01..08): persisted settings, records and
 * typed operations; out-of-scope declared at the point of use. */
export function AiDesign48Ask29() {
  return (
    <Ai48Surface client={client} title="Ask: writing, dialogue and integration" placeHref="/connect" placeLabel="Connect / Ask" />
  );
}
