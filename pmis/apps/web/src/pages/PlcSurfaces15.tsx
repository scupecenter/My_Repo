import { plc15Client } from '@/api/plc15';
import { Plc15Surface } from '@/components/Plc15Surface';

const client = plc15Client('surfaces15');

/** PLC surfaces, retention, permissions, mobile/offline, metrics and API/Webhook (PLC-126..PLC-140): persisted surface in its place under PMO. */
export function PlcSurfaces15() {
  return <Plc15Surface client={client} title="Project Life Cycle surfaces" placeHref="/pmo" placeLabel="PMO" />;
}
