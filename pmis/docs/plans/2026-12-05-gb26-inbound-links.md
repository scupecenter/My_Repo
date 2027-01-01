# G-B26: the missing inbound links (warranty, BOQ, deliverables, tools as targets)

Date: 2026-12-05. Owner: Muse. Review: registers best-practice review 2026-12-05, §2.7 (G-B26).

## Problem

No register links to `warranty_dlp`, `contract_boq`, `deliverables`, `tools_equipment`,
`daily_plan` or `site_creation` as targets except the dead 1155 rows (whose source registers do not
exist). Nothing points at a deliverable, a tool record, or a daily plan, so those registers are
unreachable as link targets from any other register.

## Decision (rule 3)

Declare the four sensible inbound links, each with its field (1081/1082 pattern: last section, max
sort_order + 5), its `register_links` row (1155 pattern: written only when the field and the target
register exist, `enforce = false` like the other new links, sort_orders from the next free, 1440),
and entry-time validation in the same migration — so these new links do not repeat G-B04
(unchecked at write time). The validation follows `b_invoice_links` (406:80) and reads
`target_state` / `target_record_type` / `same_site` from the declared row.
- `as_built.boq_record_id` → `contract_boq`: the BOQ line the as-built quantities were measured
  against (the review §1.3 notes as-built quantities have no link back to the BOQ line; BOQ is
  global, so same_site false).
- `readiness_handover.warranty_record_id` → `warranty_dlp`: the warranty/DLP counter the handover
  (PAC) starts; same site.
- `readiness_handover.deliverable_record_id` → `deliverables`: a deliverable accepted at handover;
  same site.
- `quality.tool_record_id` → `tools_equipment`: the calibrated tool/equipment the inspection was
  done with; same site.

Two of the six G-B26 targets get NO `register_links` row here, deliberately: `daily_plan` and
`site_creation` have no `register_records` rows at all (`daily_plan` lives in
`daily_plans`/`daily_plan_rows`, `site_creation` in `site_drafts`), and every link surface — the
generic picker, the orphan report, the Related panel and this trigger — reads `register_records`
of the target. A declared row would offer an empty picker and refuse every value. Making either a
`register_records`-backed register is a bigger build and is left as a follow-up; site creation
itself is linked to its site by 4213 (G-B25).

## Build

- Migration 4214: fields + links + `gb26_link_rules()` + trigger `b_gb26_links`
  (`db/sql/4214_gb26_inbound_links.sql`, byte-identical prisma mirror); `tpl_sync_all()` so the
  templates pick up the new fields.
- Tests: `apps/api/test/gb26-inbound-links.test.ts` — the four fields and link rows exist (with
  sort_orders 1440–1470, enforce false); trigger exists; bogus/malformed id refused at entry; row
  without the link accepted; empty value cleared.
- Docs: this plan; changelog fragment `docs/changelog-fragments/2026-12-05-gb26-inbound-links.md`.

## Out of scope

- Inbound links to `daily_plan` / `site_creation` as targets (not buildable as `register_links` —
  see Decision).
- `enforce = true` on the new rows (G-B03, AH-71's). The accept path is not covered by the new test
  (see 4210 plan). No Settings gate. No `HANDOVER.md` change.
