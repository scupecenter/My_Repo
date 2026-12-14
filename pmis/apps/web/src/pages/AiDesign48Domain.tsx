import { ai48Client } from '@/api/ai48';
import { Ai48Surface } from '@/components/Ai48Surface';


const client = ai48Client('domain');

/** Contracts, field, maps, scheduling, risks, procurement: persisted surface in its place (settings, records, operations). */
export function AiDesign48Domain() {
  return (
    <>
      <Ai48Surface client={client} title="Contracts, field, maps, scheduling, risks, procurement" placeHref="/sites" placeLabel="Sites" />
    </>
  );
}
