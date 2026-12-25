import { plcExternal9Client } from '@/api/aiDesign48PlcExternal9';
import { Ai48Surface } from '@/components/Ai48Surface';

/** PLC-117..125 external data (read only) during draft creation: persisted
 *  surface in its place, linked from Settings > AI > Write. The connector
 *  editor is the connector-register operation below; a definition becomes
 *  live only when an admin saves it into the stored settings. */
export function AiPlcExternal() {
  return (
    <>
      <Ai48Surface client={plcExternal9Client} title="External data while creating a draft (PLC-117..125)" placeHref="/admin/settings/ai/config" placeLabel="Settings > AI > Write" />
      <section aria-label="External read guardrails">
        <h2>Guardrails / الحواجز</h2>
        <ul>
          <li>Read only, per-connector and per-source enablement from stored settings, off by default (PLC-117/118).</li>
          <li>Egress is minimised, masked and DLP-scanned; what leaves and to where is shown first (PLC-119).</li>
          <li>Confidential, personal, financial and sensitive-location data never egress by default (PLC-120).</li>
          <li>Every fact carries source, reference, freshness and separate confidences (PLC-121); conflicts show both values and absence is unavailable, never invented (PLC-122).</li>
          <li>Cache is isolated by tenant/project/permission/source/version (PLC-123); no training use (PLC-124).</li>
          <li>Kill switches at every level; failure falls back to manual entry, never an estimate (PLC-125).</li>
        </ul>
      </section>
      <section aria-label="Mobile external read" data-testid="plc-external-mobile">
        <h2>Mobile / الجوال</h2>
        <p>On mobile the same governed read is available in this surface: connector, source and destination fields stack in one column, facts stay labelled with their source and freshness, and a failed source offers manual entry instead of an estimate. No external write exists on any surface.</p>
      </section>
    </>
  );
}
