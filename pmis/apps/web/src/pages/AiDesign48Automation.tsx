import { ai48Client } from '@/api/ai48';
import { Ai48Surface } from '@/components/Ai48Surface';


const client = ai48Client('automation');

/** Automation and operations manager: persisted surface in its place (settings, records, operations). */
export function AiDesign48Automation() {
  return (
    <>
      <Ai48Surface client={client} title="Automation and operations manager" placeHref="/settings/automation" placeLabel="Automation centre" />
    </>
  );
}
