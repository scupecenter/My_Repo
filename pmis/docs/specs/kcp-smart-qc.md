# KCP and Smart QC control points (ISDP-05)

Carrier: #3777 (visit checklists with a photo per item, migration 1507).
The merged Quality register (#3719: qc/itp/snag/ncr, re-inspection,
NCR/CAPA effectiveness) is reused; no parallel register or engine.

## Template (Settings > Screens > Field forms)
- A `check` field may carry `qc`: `{kind: kcp|smart_qc, severity:
  critical|major|minor, on_fail: none|snag|ncr|snag_ncr, blocking,
  optional, measurement {unit, min, max, required},
  comment_required_on_fail, snag_type_code, snag_scope: CW|TE,
  ncr_stage, ncr_target_days}`. A point whose `on_fail` creates a Snag
  must name an active snag type code and its stream (the type must allow
  that stream); a point whose `on_fail` creates an NCR must name its
  stage (`CW QC`/`TE QC`/`CW PAC`/`CW FAC`/`TE PAC`/`TE FAC`) and target
  days (0–365). Enforced in Settings, the API and the database door.
- A required control point is answered pass/fail and its photo is
  mandatory, pass or fail. A non-critical point may be optional and left
  unanswered (recorded `skipped`); an answered point follows the same
  photo rule. A critical point must name a Snag and/or NCR follow-up.
- A measurement outside its acceptance limits fails the point even when
  ticked pass; a failure takes its comment (unless switched off).
- Form `quality` settings: enabled, independent approver, required
  task / work-order / acceptance links, decision SLA days, sampling
  rate, acceptance limits (minimum pass rate, maximum failed critical
  points), AI draft, notify on submit / on decision. Defaults: enabled,
  independent approver, SLA 3 days, sampling 100%, notifications on, AI
  draft off. Sampling is deterministic per submission in the database
  door; critical and blocking points are always inspected and a
  sampled-out point is recorded `skipped`, never silently lost.
- The template version and the point/quality snapshots are pinned on
  every point row, so editing the template later never changes a
  submitted point retroactively.

## Execution (Field mode, offline first)
- The executor answers each point pass/fail, enters its measurement and
  comment where configured, and photographs it on the device (shrunk,
  queued in the existing outbox, sent when online).
- `POST /sites/{site_id}/field-forms` with `links {task_id,
  work_order_ref, acceptance_record_id}` writes one
  `field_form_qc_points` row per point (pending) and, for every failed
  inspected point (a measurement-limit failure included; skipped points
  create nothing), creates its follow-up records in the same
  transaction: the Snag in `snags` (configured active type/stream,
  severity mapped, raised by the System actor with the executor as
  finder, linked task carried, snag entry level notified) and/or the
  NCR record in `register_records` (Quality register, `record_type`
  `ncr`, configured stage, Hold for KCP / Witness for Smart QC, target
  date from `ncr_target_days`, entry state for the Quality entry
  holders). The point links the created records (`snag_id`,
  `ncr_record_id`, each unique, never replaced); a replay by `client_id`
  creates nothing twice, and a follow-up that cannot be created (type
  gone/inactive/wrong stream, severity inactive, Quality register
  unavailable or out of scope) refuses the submission. The central
  notification engine tells the admins (`quality_qc_submitted`) and the
  Quality entry holders (`quality_qc_followup`).

## Decision
- `POST /field-forms/{id}/qc-decision` approves, rejects or sends one
  point back for rework (note required; the reworked submission links
  back with `links.rework_of_submission_id` and acceptance stays
  blocked meanwhile):
  Quality approve right in the region, approver different from the
  executor (always for critical), a failed point is never approved, a
  rejection needs a note, and an existing Snag / Quality NCR record of
  the same site may be linked (`snag_id`, `ncr_record_id`) only where
  the point has none yet — an auto-created link is never replaced. A
  decided point is history
  (trigger guard). The executor is notified centrally.
- A blocking point that failed or is still pending blocks acceptance
  (`overall.acceptance_blocked`).

## Reading, reports, AI
- Field mode > Forms lists the sent forms of the site; a form with control
  points opens its QC review there: every point with result, status,
  measurement, comment, Snag/NCR and task/work-order/acceptance links, its
  photo evidence on demand (`GET /field-forms/{id}/photos/{key}`), the
  approve / reject / rework decision with its note (and an optional existing
  Snag/NCR link), the site QC report summary and the AI draft where enabled.
- Removing the last control point of a form keeps its `quality` settings
  switched off (Settings shows the section whenever the settings exist, and
  the API/database door never store enabled quality with no point), so the
  editor can always save and later add a point back.
- `GET /field-forms/{id}/qc` — points, links, overall verdict.
- `GET /sites/{site_id}/field-forms/qc-report` — live aggregate by
  kind/result/status, critical failures, blocking open, overdue pending,
  pass rate (dashboard/report reading; no hand-written numbers).
- The Dashboard quality card (`ops_quality`) shows the points live
  (`quality.qc_points` in `GET /dashboard/ops`, through the
  `field_form_qc_dashboard` door under the quality view): pass/fail and
  pass rate (skipped points outside the denominator), waiting for
  decision, KCP/Smart QC split, critical failures, blocking open, and
  the Snags/NCRs created at failure.
- `POST /field-forms/{id}/qc-ai-draft` — governed AI/Ask draft summary
  only when enabled; it never approves, rejects, or closes a Snag or
  an NCR/CAPA.

## Data protection
- `field_form_qc_points` is a door table: RLS forced, no direct grant,
  dual revoke in `app_grants.sql`, KEEP in `data_reset_plan()`, written
  only by `field_form_submit` / `field_form_qc_decide`, audited.
