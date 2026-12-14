import { plc22Client } from '@/api/plc22';
import { Plc22Surface } from '@/components/Plc22Surface';

const client = plc22Client('creation22');

/** PLC project creation and settings foundation (PLC-041..PLC-062): persisted
 *  surface in its place under PMO. One project record and one creation screen;
 *  drafts stay outside execution surfaces until approval and activation. */
export function PlcCreation22() {
  return (
    <>
      <Plc22Surface client={client} title="Project creation and settings (PLC-041..062)" placeHref="/pmo" placeLabel="PMO" />
      <section aria-label="Mobile project creation" data-testid="plc-creation-mobile">
        <h2>Mobile / الجوال</h2>
        <p>On mobile the same creation steps, deficiency list and effective-setting chain stack in one column; a draft can be opened, resumed and completed, while approval and activation stay separate recorded decisions and sensitive fields stay masked without permission.</p>
      </section>
    </>
  );
}
