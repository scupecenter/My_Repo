import { plc28Client } from '@/api/plc28';
import { Plc28Surface } from '@/components/Plc28Surface';

const client = plc28Client('foundation28');

/** PLC reference, template, stages, gates and milestones (PLC-001..PLC-028): persisted surface in its place under PMO. */
export function PlcFoundation28() {
  return <Plc28Surface client={client} title="Project Life Cycle foundation" placeHref="/pmo" placeLabel="PMO" />;
}
