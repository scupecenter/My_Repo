# Decision 553 cross-cutting registration — items 87, 88, 89

Scope: item 87 (links/events/automation for every item 78–85 through the
existing engines), item 88 (the three mandatory rules), item 89 (carrier,
check, merge and acceptance sequence). Decisions 553/554: every item is
complete with full features, settings, relations, links and its correct
execution place; nothing is dropped.

## Existing engines — the only registration places (no parallel engine)

Live audit 2026-12-24, main `c637b879ab86`:

- Relations: `EntityRelatedService` / `EntityRelated.tsx` on main,
  including the Relationship & Trigger Impact View over
  `record_related`, `link_triggers` and `automation_flows` (#4396,
  migration 12707, merged). No second relations table.
- Events: carrier #4397 (open) adds the Event Coverage Registry seeded
  with the 11 core units and `automation_event_coverage_emit()` into
  the one Outbox. Its migration number collides with main and must be
  renumbered on union before merge. Event Coverage is not on main yet.
- Automation: `automation_flows` (4297), ordered event bus (4298),
  automation tower (99962, read door 99963) on main; carrier #4380
  (open, migration 99980) adds OPS-01..05 reliability (echo guard,
  conflict policy, saga, service identities, dry-run). Carrier #4403
  (open) closes the link-trigger proposal loop with one deduped
  Outbox event; its migration number collides with main's 99963 and
  must be renumbered on union before merge.
- Notifications stay the one central unit; every event below notifies
  through it, never through a per-module sender.

## Item 87 — registration matrix for items 78–85 (gaps named)

None of the events below is seeded in #4397's 11-unit registry yet, and
none of the new entity kinds is registered in EntityRelated yet. That is
the gap: each item's own carrier must add its registry row(s), entity
kind(s), link types and automation flow seeds **in the existing tables**,
in the same migration discipline (byte-identical `db/sql` mirror,
reservation row). No item may create its own event table, relations
table or automation engine.

| Item | Entity kinds / links (EntityRelated) | Events (Event Coverage → Outbox) | Automation (flows/link_triggers) |
| --- | --- | --- | --- |
| 78 merge gate | PR ↔ main ↔ checks ↔ migration reservations | `merge_gate.passed/failed/blocked`, `main.green/red` | stop merges + escalate merge owner on repeated failure |
| 79 OTel/SLO | service ↔ project ↔ job_run ↔ connector ↔ incident | `slo.breached`, `error_budget.warning/recovered` | alert, escalate, open incident, link Automation Tower |
| 80 What-If | scenario ↔ project ↔ baseline ↔ task ↔ risk ↔ change_request | `whatif.created/computed/compared/promoted/rejected` | recompute on input change, tolerance breach alert |
| 81 AI citations/eval | answer ↔ citation ↔ record/document ↔ eval_run ↔ model/prompt version | `ai.answer.cited/uncited_blocked`, `ai.eval.failed/passed`, `ai.feedback.received` | block publish on eval failure, escalate AI owner |
| 82 e-Signature | signature ↔ document ↔ approval ↔ user/delegation ↔ project | `signature.requested/signed/declined/expired/verified/revoked` | reminder, escalation, close approval at quorum |
| 83 P6/MS Project + EVM | external_schedule ↔ project ↔ WBS/task ↔ baseline ↔ cost | `schedule.imported/exported/conflict`, `evm.threshold_breached` | scheduled sync, deviation alert, open change/risk |
| 84 Contractor/3-Way | contractor ↔ contract/PO ↔ receipt ↔ invoice ↔ payment ↔ project | `contractor.invoice_submitted`, `match.passed/failed`, `payment.blocked/released` | instant match, mismatch alert, escalate FIN_ADVISOR |
| 85 Offline mobile | device ↔ user ↔ project/site ↔ task/record ↔ attachment | `mobile.sync_started/completed/conflict/failed`, `device_revoked` | retry backoff, conflict alert, unsynced-data reminder |

Every event carries `project_id` (or an explicit platform scope for
78/79), `module_key`, reason, dedupe key, echo guard and audit trail.
Every automation flow supports dry-run, safe stop, SLA/escalation and
heartbeat. Acceptance per item: a no-loop test and a Project A/B
no-leakage test through relations, events and notifications.

## Item 88 — the three mandatory rules (gate for every carrier 78–87)

1. **No parallel engine/register/door.** Reuse the existing engines;
   one source of truth. A carrier that adds a second event table,
   relations table, automation engine, notification sender or AI door
   fails audit.
2. **Complete settings, screen activation.** Safe default-off where
   applicable, registry-declared settings with `where_used`, audit,
   rollback, step-up, sealed secret never displayed, connection test,
   activate/deactivate/delete from screen, no extra code after.
3. **Isolation, least privilege, HITL, audit.** Forced RLS and
   `project_id` before any read/retrieval/embedding; least-privilege
   permissions (no new broad key); human approval for writes and for
   financial/governance approval; complete audit log without secrets.

## Item 89 — carrier, check, merge, acceptance sequence

Single merge owner only; the author of a carrier does not merge it. No
carrier jumps a required predecessor; no baseline raise; no gate
weakening; duplicate closure only with 100% proof; #3497 absolutely
last.

1. **78 first:** architecture drift regenerated on current main and
   green main, then `enforce_admins=true` with the narrow bot
   exception. Nothing merges over a red main.
2. **87 foundations next:** #4397 (Event Coverage registry), #4380
   (automation reliability), #4403 (link-trigger loop) — each unioned
   to current main, migrations renumbered on conflict, 8/8 exact-head
   clean, audit PASS. (#4396 EntityRelated impact is already merged.)
3. **Item carriers 79–85** in dependency order (79 observability
   early so later carriers are measurable; 81 after decision-551 AI
   carriers #4268 → #4056 → #4057 → #4089 → #4402 → #4219 → #4220 →
   #4080; 80/83 share schedule/EVM surfaces so one carrier or a strict
   order, never parallel edits of the same files). Each carrier seeds
   its item-87 registry rows in the same PR.
4. **Acceptance is separate** from registration, push and merge: live
   item-by-item proof, A/B isolation, no-loop tests, then Master
   read-back. Registration ≠ pushed ≠ 8/8 ≠ merged ≠ accepted.

## Item 78 gate and drift (this carrier, on main `c637b879ab86`)

- Drift: `merged-system.md` and `relations-map.md` regenerated with
  `generate-diagrams.mjs` on current main (no hand edit, no baseline
  file touched); `generate-diagrams.mjs --check` passes.
- Gate: `merge-gates.yml` had no `pull_request` trigger, so its
  collision, ancestor-chain and hot-file steps never ran on pull
  requests; the trigger is added (no base/path filter) without adding
  any required context. Its `cancel-in-progress` no longer cancels
  runs on `main`. `quality-tools.yml` and `codeql.yml` deliberately
  keep no `pull_request` trigger (owner decision 2026-12-22: pull
  requests run only the 8 required checks) and keep superseded-main
  cancellation; their stale header comments were corrected to say so.
  `enforce_admins` is not enabled and protection is not expanded
  before main is measured green on its exact head.
- Items 87–89: the matrix, the three rules and the single-merge-owner
  sequence above are complete as registration; the actual registry
  rows, entity kinds and flow seeds for items 79–85 belong in each
  item's own carrier, in the existing tables, once the foundation
  carriers (#4397/#4380/#4403) land — seeding them here would create
  a parallel registration path and migration collisions.
