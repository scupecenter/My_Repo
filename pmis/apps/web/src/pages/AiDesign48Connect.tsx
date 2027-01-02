import { ai48Client } from '@/api/ai48';
import { Ai48Surface } from '@/components/Ai48Surface';


const client = ai48Client('connect');

/** Connect: meetings, mail, voice, notifications: persisted surface in its place (settings, records, operations). */
export function AiDesign48Connect() {
  return (
    <>
      <Ai48Surface client={client} title="Connect: meetings, mail, voice, notifications" placeHref="/connect" placeLabel="Connect" />
    </>
  );
}
