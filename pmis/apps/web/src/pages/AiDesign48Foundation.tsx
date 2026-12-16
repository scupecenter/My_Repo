import { design48FoundationClient } from '@/api/aiDesign48Foundation';
import { Ai48Surface } from '@/components/Ai48Surface';


const client = design48FoundationClient;

/** AI foundation, quarantine, training, translation, tone, tools, backup: persisted surface in its place (settings, records, operations). */
export function AiDesign48Foundation() {
  return (
    <>
      <Ai48Surface client={client} title="AI foundation, quarantine, training, translation, tone, tools, backup" placeHref="/settings" placeLabel="Settings" />
    </>
  );
}
