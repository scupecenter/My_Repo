import { design48Report22Client } from '@/api/aiDesign48Report22';
import { Ai48Surface } from '@/components/Ai48Surface';

const client = design48Report22Client;

/** Report Center AI surface in its place (AI-03.01..16, PLATREV-20/21/23/24/25/30):
 * persisted settings, records and typed operations; out-of-scope declared at
 * the point of use. Report approval is never data approval. */
export function AiDesign48Report22() {
  return (
    <Ai48Surface client={client} title="Report Center: AI analysis and customized reports" placeHref="/reports/center" placeLabel="Report Center" />
  );
}
