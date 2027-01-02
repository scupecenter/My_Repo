import { design48AutomationClient } from '@/api/aiDesign48Automation';
import { Ai48Surface } from '@/components/Ai48Surface';


const client = design48AutomationClient;

/** Automation and operations manager: persisted surface in its place (settings, records, operations). */
export function AiDesign48Automation() {
  return (
    <>
      <Ai48Surface client={client} title="Automation and operations manager" placeHref="/admin/settings/alerts/automation" placeLabel="Automation centre" />
      <section aria-label="Automation guardrails">
        <h2>Guardrails / الحواجز</h2>
        <ul>
          <li>Idempotency, hourly/daily rate caps, bounded retry to DLQ with owner alert, per-run timeout (AI-05.03).</li>
          <li>High-impact actions need approval in every mode; only a narrow approved audited unexpired exception waives it (AI-05.04).</li>
          <li>Loop and same-record conflict detection blocks co-activation (AI-05.06); goal plans are review-only (AI-05.07).</li>
          <li>Consult-only / draft-with-approval / low-impact modes stop at high steps (AI-05.08).</li>
          <li>Never sign, pay, send externally or delete; data edits only via AI-03.16 governed write; requester grants only (AI-05.10).</li>
          <li>Instance trace, stuck SLA and safe replay; one job_registry with approvals inbox; settings_changed into automation.</li>
        </ul>
      </section>
    </>
  );
}
