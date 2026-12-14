# Quality failure, NCR/CAPA effectiveness (0.15.11990, migration 11990)

Anchors PLC-022 (conditional pass), PLC-078 (QC/NCR relations), PLC-132
(QC surface context). The chain lives in the existing Quality register
(record types qc/itp/snag/ncr) — no parallel register, no second CAPA
engine, no duplicate of the separate NCR register carriers.

- Failed test/inspection -> non-conformance: `POST
  /registers/quality/records/{id}/ncr` raises the ONE `ncr` record of a
  failed approved QC/ITP inspection (`<code>-NCR`, `linked_record` =
  failed code, `failure_event_key` = the idempotency key of the event,
  severity/description/stage/activity/contractor carried, SLA due date
  from settings). A repeat call answers the existing NCR. One failure
  event, one record.
- Root cause -> corrective/preventive action -> owner -> due date live
  on the NCR record (migration 11990 fields), edited and approved
  through the normal register door and L1/L2 route; transitions notify
  the holders through the central notification engine.
- Retest: `POST .../reinspect` creates the linked re-inspection
  (Pending, `<code>-R<n>`); one open follow-up per failure, and a
  passed approved re-inspection closes the event to new follow-ups.
- Independent reviewer + effectiveness: `POST .../capa-close` verifies
  closure only with named evidence, a passed approved retest, an
  effectiveness check whose due date arrived, and a reviewer who is
  neither action owner nor raiser. A notification or an Ask answer
  never closes an NCR.
- Blocking: a critical open NCR blocks acceptance/readiness approval
  for its site (409 naming the NCR codes) while
  `critical_blocks_acceptance` is on — the gate/acceptance/contractor
  link (the contractor is the record external party).
- Settings `ui.features.quality_capa`: enabled, ncr_severities,
  sla_days per severity, critical_blocks_acceptance,
  independent_reviewer, effectiveness_days, recheck_required (seed in
  code and web; admin-edited through the ui-features door).
- Conditional pass (PLC-022): conditions carry owner, due date and
  closure evidence; open conditions stay visible to indicators/gates
  (`conditionalPassErrors`/`openConditions`).
- Surfaces: the same register records read in lists/exports/reports,
  AI record reading and mobile through the existing register doors;
  drawer buttons raise the NCR and verify CAPA closure.
