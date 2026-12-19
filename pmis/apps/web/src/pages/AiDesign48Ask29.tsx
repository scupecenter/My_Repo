import { design48Ask29Client } from '@/api/aiDesign48Ask29';
import { Ai48Surface } from '@/components/Ai48Surface';

/** Ask writing/dialogue/integration surface in its place (PLATREV-08, AI-11.02,
 * AI-13 writing, ASK-01..12, INT-01..08): persisted settings, records and
 * typed operations; out-of-scope declared at the point of use. */
export function AiDesign48Ask29() {
  return (
    <Ai48Surface client={design48Ask29Client} title="Ask: writing, dialogue and integration" placeHref="/connect" placeLabel="Connect / Ask" />
  );
}
