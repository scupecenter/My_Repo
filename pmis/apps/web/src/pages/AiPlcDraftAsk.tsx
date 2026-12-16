import { ai48Client } from '@/api/ai48';
import { Ai48Surface } from '@/components/Ai48Surface';

const client = ai48Client('plcask11');

/** PLC draft Ask (PLC-106..116): persisted surface in its place, linked from the Ask panel. */
export function AiPlcDraftAsk() {
  return <Ai48Surface client={client} title="PLC draft Ask — presence, context, proposals, Diff and limits" placeHref="/ask" placeLabel="Ask" />;
}
