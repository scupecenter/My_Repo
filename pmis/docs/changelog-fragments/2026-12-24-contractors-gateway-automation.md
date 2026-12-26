# Contractors/vendors gateway — automation, settings, acceptance (carrier 3)

- One event catalogue (assignment, due, overdue, delivery, acceptance, rejection,
  document upload, date suggestion/approval, access expiry, lock, cancellation,
  company suspension) emitted through the existing orchestration outbox
  (`automation_emit_event`, 4297/4298): canonical dedupe, echo guard, ordering,
  retry and dead-letter are the outbox's, not a new queue.
- Automatic routing by specialization: QC/Acceptance/Snag to `QC_GENERAL`,
  sensitive work to `QA_ASSURANCE` (seeded in migration 999691), CW dates to
  `CW_TL`, TE dates to `TE_TL`, financial/IPC to `FIN_ADVISOR` + `PM`.
- Rejection loop preserves the rejected version with its mandatory reason and
  reopens a new working version; reminder/escalation/access-expiry planning is
  evaluated by the existing Automation Tower — no gateway cron.
- Complete settings set declared in `settings_registry` and written through the
  settings-engine door (`portal.enabled`, `portal.unlock_trigger`,
  `portal.auto_freeze_on_po_close`, `portal.auto_revoke_when_no_active_po`,
  `portal.require_gps_for_qc_photos`, `portal.access_expiry_alert_days`, reminder,
  escalation, rejection-reason and sensitive-QA switches), all OFF/manual until
  an admin activates the gateway.
- Acceptance suite `contractors-gateway-automation.test.ts` (isolation A/B,
  unassigned, forbidden field, invalid date, infected file, suspended company,
  one-event dedupe, full mobile scenario) linked to the web E2E suite
  (`apps/web/e2e/contractors-gateway.spec.ts`).
