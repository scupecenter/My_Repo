# G-B04 (1 of 3): entry-time validation for the procurement/warehouse links

Date: 2026-12-05. Review: registers best-practice review 2026-12-05, §2.7 (G-B04).

## Problem

27 of the 42 landed `register_links` rows have neither generic enforcement (`enforce = false`
everywhere, G-B03) nor a hand-written validation trigger, so a value typed or imported into a link
field is accepted at write time. (The review counts 28; recounting its §4.3 list gives 27 — the
28th is the dead G-B01 link, whose target register does not exist.) The migrations themselves say
"Switch the check on in Settings after the orphan check" (1082:5, 1087:5) — that switch was never
flipped. This PR covers the 5 procurement/warehouse links; 4211 covers the 8 site-chain links and
4212 the 6 issue/risk/meeting/lesson links.

## Decision (rule 3)

Build hand-written entry-time triggers following the `b_invoice_links` (406:80) /
`b_fa_advance_link` (406:39) pattern: entry only, only when the value changed, an empty value
clears the key, and the id must be a current approved record of the target that the caller can see
(and of the same site where the declaration says so). `target_state`, `target_record_type` and
`same_site` are read from the declared `register_links` row at run time, so a later catalogue
change — e.g. the G-B08 `same_site = true` fix in open PR #3040 for the grid-power, contract_boq and
meetings procurement links — applies without code. One trigger function per family, with an explicit
allowlist of (register, field) pairs, so the function can never drift onto links owned elsewhere.

## Build

- Migration 4210: `gb04_proc_wh_link_rules()` + trigger `b_gb04_proc_wh_links`
  (`db/sql/4210_gb04_proc_wh_links.sql`, byte-identical prisma mirror).
  - the grid-power register's `procurement_record_id` → procurement (1080)
  - `meetings.procurement_record_id` → procurement (888)
  - `contract_boq.procurement_record_id` → procurement (1130)
  - `as_built.warehouse_record_id` → warehouse (888, same site)
  - `tools_equipment.warehouse_record_id` → warehouse (1082)
- Tests: `apps/api/test/gb04-proc-wh-links.test.ts` — trigger exists; bogus/malformed id refused at
  entry; row without the link accepted; empty value cleared.
- Docs: this plan; changelog fragment `docs/changelog-fragments/2026-12-05-gb04-proc-wh-links.md`.

## Out of scope

- The 8 contractor/company links (G-B07) — owned by the AH-71 group (a) build; not duplicated here.
- The generic `enforce` switch (G-B03) — also AH-71's; these triggers stay in force whether or not
  it is ever flipped.
- The accept path (an approved target passes) is not covered by the new test — it needs a full
  approved record through the API; the lookup is the same code as `register_link_rules()`, covered
  by `invoice-links.test.ts`. CI runs the full suite.
- No Settings gate: the 406 pattern has none, and the switch the migrations name is the `enforce`
  catalogue switch (G-B03, AH-71's), not a new settings key.
- No change to `HANDOVER.md` (living status doc; the coordinator records the merge).
