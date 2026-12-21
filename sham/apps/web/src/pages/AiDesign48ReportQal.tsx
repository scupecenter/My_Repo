import { ai48Client } from '@/api/ai48';
import { Ai48Surface } from '@/components/Ai48Surface';


const client = ai48Client('report-qal');

/** Report Center clarification and quick access: persisted surface in its place (settings, records, operations). */
export function AiDesign48ReportQal() {
  return (
    <>
      <Ai48Surface client={client} title="Report Center clarification and quick access" placeHref="/reports" placeLabel="Report Center" />
    </>
  );
}
