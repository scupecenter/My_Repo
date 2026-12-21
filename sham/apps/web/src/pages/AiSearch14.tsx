import { ai48Client } from '@/api/ai48';
import { Ai48Surface } from '@/components/Ai48Surface';

const client = ai48Client('search14');

/** Ask search, knowledge, citation, glossary, meetings and messages (13 items): persisted surface in its place. */
export function AiSearch14() {
  return <Ai48Surface client={client} title="Ask search, knowledge, citation, glossary, meetings and messages" placeHref="/ask" placeLabel="Ask" />;
}
