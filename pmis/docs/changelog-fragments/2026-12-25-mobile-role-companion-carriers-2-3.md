# Mobile Role-Aware Companion carriers 2 and 3 (items 104-117)

- Native Connect Mobile client contract (`role-companion.ts`): automatic
  routing to the 4 role interfaces (internal field, isolated external
  contractor, leaders/reviewers, executive with Executive Pulse), short
  light lists, camera GPS/timestamp bound to authorized records, offline
  idempotency with lock on revoke/company suspension/PO-WO close,
  identifier-only push alerts, settings gates OFF until activation, and
  the explicit list of heavy editors that never move to mobile.
- Server authorization rules (`mobile-role-companion.rules.ts`):
  most-restrictive interface routing, contractor company/assignment
  isolation, offline admission exactly once per idempotency key,
  executive MFA/step-up freshness, QC geofence, identifier-only push
  sanitization, and Outbox event names with dedupe keys (no
  mobile-specific cron).
- Adversarial tests for both sides: contractor A/B isolation, offline
  exactly-once, stop after revoke, CW/TE/QC routing, executive step-up.
- One existing application only; no second app, no heavy web editors on
  the phone. Build-carrier work stays in the mobile builds carrier.
- Wiring completion: the web shell routes the exact decision 557 role
  codes (SITE_ENG/FIELD_TEAM_LEADER, CONTRACTOR_TEAM_LEADER,
  CW_TL/TE_TL/QC_GENERAL/QA_ASSURANCE, PM/PMO_MANAGER/SPONSOR/STEERING)
  to their one interface before any heuristic, most restrictive first,
  and the native contract derives its gates from the one
  `settings.interfaces` contract instead of a second settings source.
