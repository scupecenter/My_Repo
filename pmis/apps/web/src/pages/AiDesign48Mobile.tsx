import { ai48Client } from '@/api/ai48';
import { Ai48Surface } from '@/components/Ai48Surface';
import { ConnectMobileAiPanel } from '@/components/ConnectMobileAiPanel';

const client = ai48Client('mobile');

/** Connect Mobile: persisted surface in its place (settings, records, operations). */
export function AiDesign48Mobile() {
  return (
    <>
      <Ai48Surface client={client} title="Connect Mobile" placeHref="/field" placeLabel="Field" />
      <ConnectMobileAiPanel />
    </>
  );
}
