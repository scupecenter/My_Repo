# Field Work Orders (ISDP-02) + Subcontractor & ESAR (ISDP-03) — migration 8102

Governed register `corrective_work_orders` (EN/AR), site-scoped (project via the site), several per site, two approval levels: L1 executor entry, L2 independent approval. No parallel engine: audit, region scope, Matrix permissions, declared links, template `TPL-CORRECTIVE-WORK-ORDERS`, nav, data-reset part, expiry/SLA radar and central notifications come from the register / notification engines. No grant is seeded; the admin names Matrix holders. External activation off by default.

## ISDP-02 — assignment to closure
- Lifecycle: Reported → Triaged → Assigned → InProgress / WaitingParts → Resolved → Verified → Closed (Reopened / Cancelled). Lists editable in Settings > Dropdown lists.
- SLA: `sla_hours` per priority in the register rules (`work_orders`), `sla_due_date` on the expiry radar (lead days [7, 3, 1], editable); summary counts breached live.
- Closure needs evidence (`closure_evidence`, before evidence, GPS, offline capture time) and actual end; verification needs a passed result by a verifier who is not the executor (separation of duties enforced on save, submit and approve in `work-orders.rules.ts`).
- Links: task code, asset, quality/defect, materials/warehouse, acceptance tests.
- Field/mobile offline: required fields are simple types, so the generic field offline entry supports the register; evidence refs + GPS + `offline_captured_at` ride the same record.

## ISDP-03 — subcontractor, ESAR, money
- Subcontractor is explicit: `subcontractor_record_id` (contractors register), main contractor kept in the chain, tier (capped by `max_subcontract_tier`), approval ref, flow-down terms, contract required. Same party as main contractor is refused.
- ESAR per work order: number, result (Accepted / ConditionallyAccepted / Rejected), date, acceptor independent of executor and verifier. Close and payment approval require ESAR acceptance (settings can relax).
- Money: contract/BOQ line + contract ref, PR/PO (procurement link + numbers), budget, parts/labour/total cost, claimed, paid, payment state, invoice link. Paid never exceeds claimed; budget overrun blocks payment approval.
- Dashboard/reports: `GET /registers/corrective_work_orders/summary` (live, region-scoped). AI/Ask: `POST .../records/{id}/ai-draft`, draft only, off by default (`ai_draft_enabled`); AI never closes, verifies, accepts, approves or pays.
