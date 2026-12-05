# [SPEC] AH-71 G-B03: the orphan check of the link-enforce decision

Status: built in this PR (migration 4174, contract 0.15.4174). Stacked on #3104 (base branch `feat/ah71a-link-validation`), whose 4163 flips `enforce = true` for the 38 links.

## Agreed requirements
Registers best-practice review 2026-12-05 §2.7, item G-B03 ("enforce with orphan check"): the generic link check (0409/0410, trigger `b_register_links`) is switched on where it has a rule to enforce, with an orphan check that tells the operator how many existing rows the enforced rule would refuse on their next edit.

## Decisions and source
- The flip itself is 4163 in #3104 (38 YES, 4 NO, decided link by link; old rows are never refused until edited). This PR adds the orphan check the review pairs with it.
- `register_link_orphans()` (0409) counts only a value with no current record of the target at all. The enforced rule refuses more: not a record id, target not in the declared state, another record type, failing the 0410 data filters, another site for a same_site link. An orphan check that undercounts what enforcement refuses is not the check the review asked for, so the new report counts exactly what `b_register_links` would refuse.
- Per-caller visibility (app_region_read / wf_actor_regions) is left out on purpose: it is an operator report across regions, like `register_link_orphans()`. Operator and ops use only: owner pmis_definer, EXECUTE revoked from PUBLIC, granted to pmis_definer only, no grant to the app role.
- Read only: nothing is refused, updated or deleted. No table, no trigger, no permission key; additive.
- The report loops over links with `enforce = true` (`is_active`), so it always follows the Settings switch.

## What was built
- Database (migration 4174, byte-identical mirror `db/sql/4174_ah71_link_orphan_check.sql`): `register_link_enforce_orphans()` returns, per enforced link, `rows_with_value` and `refused_rows`.
- Tests: `test/ah71-link-orphan-check.test.ts` (refused kinds, the difference against the 0409 report, non-enforced links absent, read-only, record types, a site-less row).

## Excluded, with reasons
- No UI and no API endpoint: the 0409 report has none either (ops run it); 0650 already alerts on the 0409 counts. Widening the alert is a separate decision.
- The four links that stay `enforce = false` (4163 header: hlc.procurement_record_id, financial_advances.advance_id, issues.risk_entity_id, dismantle.closing_rn_id) are absent from the report by design; the 0409 report still covers them.
