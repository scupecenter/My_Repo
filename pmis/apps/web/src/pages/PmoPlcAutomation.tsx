import { ai48Client } from '@/api/ai48';
import { Ai48Surface } from '@/components/Ai48Surface';

const client = ai48Client('plc32');

/** PLC relations, triggers and full automation (PLC-074..PLC-105): persisted surface in its PMO place. */
export function PmoPlcAutomation() {
  return <Ai48Surface client={client} title="PLC relations, triggers and full automation" placeHref="/pmo" placeLabel="PMO" />;
}
