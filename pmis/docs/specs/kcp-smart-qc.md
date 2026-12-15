# KCP and Smart QC control points (ISDP-05)

Carrier: #3777 (visit checklists with a photo per item, migration 1507).
The merged Quality register (#3719: qc/itp/snag/ncr, re-inspection,
NCR/CAPA effectiveness) is reused; no parallel register or engine.

## Template (Settings > Screens > Field forms)
- A `check` field may carry `qc`: `{kind: kcp|smart_qc, severity:
  critical|major|minor, on_fail: none|snag|ncr|snag_ncr, blocking}`.
- A control point is always required, always answered pass/fail, and its
  photo is mandatory for every point, pass or fail. A critical point must
  name a Snag and/or NCR follow-up.
- Form `quality` settings: enabled, independent approver, required
  task / work-order / acceptance links, decision SLA days, AI draft,
  notify on submit / on decision. Defaults: enabled, independent
  approver, SLA 3 days, notifications on, AI draft off.

## Execution (Field mode, offline first)
- The executor answers each point pass/fail and photographs it on the
  device (shrunk, queued in the existing outbox, sent when online).
- `POST /sites/{site_id}/field-forms` with `links {task_id,
  work_order_ref, acceptance_record_id}` writes one
  `field_form_qc_points` row per point (pending), records the Snag
  and/or NCR/CAPA follow-up of a failed point, and notifies through the
  central notification engine. A replay never writes twice.

## Decision
- `POST /field-forms/{id}/qc-decision` approves/rejects one point:
  Quality approve right in the region, approver different from the
  executor (always for critical), a failed point is never approved, a
  rejection needs a note, and an existing Snag / Quality NCR record may
  be linked (`snag_id`, `ncr_record_id`). A decided point is history
  (trigger guard). The executor is notified centrally.
- A blocking point that failed or is still pending blocks acceptance
  (`overall.acceptance_blocked`).

## Reading, reports, AI
- `GET /field-forms/{id}/qc` — points, links, overall verdict.
- `GET /sites/{site_id}/field-forms/qc-report` — live aggregate by
  kind/result/status, critical failures, blocking open, overdue pending,
  pass rate (dashboard/report reading; no hand-written numbers).
- `POST /field-forms/{id}/qc-ai-draft` — governed AI/Ask draft summary
  only when enabled; it never approves, rejects, or closes a Snag or
  an NCR/CAPA.

## Data protection
- `field_form_qc_points` is a door table: RLS forced, no direct grant,
  dual revoke in `app_grants.sql`, KEEP in `data_reset_plan()`, written
  only by `field_form_submit` / `field_form_qc_decide`, audited.
