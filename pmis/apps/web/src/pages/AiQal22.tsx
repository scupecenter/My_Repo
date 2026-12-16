import { ai48Client } from '@/api/ai48';
import { Ai48Surface } from '@/components/Ai48Surface';

const client = ai48Client('qal22');

/** Quick-access layer settings and operations (QAL-01..07,09..18,20,21,23,26,27): persisted surface in its place. */
export function AiQal22() {
  return <Ai48Surface client={client} title="Quick access layer (Ask entry, panel, shortcuts, appearance)" placeHref="/reports" placeLabel="Report Center" />;
}
