# LNK-16: a typed link from a Daily Plan row to a register record

## Problem
A row of the Daily Plan is the work of one site on one day. The snag it fixes, the procurement record it waits on or the RN it closes lives in a register, and today nothing on the row names it: people write the record number into the Remark, which nothing can follow.

## Decision
The row gains a typed link: `link_register_key` (REFERENCES `register_definitions`, ON UPDATE CASCADE) and `link_record_id` (the logical record id `register_records.entity_id`, as the register link columns store it). Both or neither (CHECK). No new table, no permission key, no RLS change: the row keeps the region row security of 0149 and the L1 edit right of the plan. Off by default: the interface features setting gains the section `daily_plan_links` (`enabled`, off), switched on in Settings > Screens > Interface.

## Rules
- Writing goes through one door, `dp_set_row_link` (`PUT /daily-plans/{date}/regions/{region_id}/sites/{site_id}/link`): the same gates as `dp_save_row` (L1 of the region, unlocked day, If-Match version, the site must be a visible row of the plan). `record_id` null clears the link. Every change is audited with before and after (`daily_plan.row_changed`).
- The record must be a current, not voided record of the named register, of the site of the plan row (or a global record), and readable by the caller (their own regions on that register, `wf_actor_regions`). Anything else is 422, nothing is guessed.
- Reading: the row's json gains `link` = the register, the id, and the label and page of the record through `custom_link_json` (4580, reused, not duplicated). A record the caller may not read shows the bare id with no label (the rule of 4580). A frozen (locked) row keeps whatever the link was at lock time.
- The Related records panel of the record gains the new source `daily_plan` / `record_link` (the closed table-link list): the plan rows that link to the record, newest first, while the feature is on. The rows are read through the definer `dp_record_links` (the daily-plan tables stay sealed from `pmis_app`); the region scope and the Daily Plan view right of the caller are checked row by row.
- While the feature is off the write door refuses (`feature_off`) and the Related source stays out; links already set are kept and show again when it is on.

## Where it shows and how it is written
- My Work > Daily Plan: while the feature is on, each row of an editor (L1) has a link button; a linked row shows a link mark on its Site ID that opens the record. The dialog names the register (the list of registers the caller sees) and takes the record id.
- Settings > Screens > Interface: the section "Daily Plan record links" with the one switch.

## Not included (this version)
- A record picker by number: the dialog takes the pasted record id only (its page shows it). The lookup of 4580 (`custom_link_resolve`) can fill this later.
- No import/template column, no export column, no bulk set.

## Migration
4681, additive: two columns and one index on `daily_plan_rows`, the switch read `dp_link_on` (ui.features seed and validate patched in place, the 1444/1531 pattern), the door `dp_set_row_link`, the display helpers `dp_row_link_json` and `dp_record_links`, `dp_row_json` and `record_related` patched in place by text anchor (RAISE if missing). `pmis_app` executes the door, the switch and the Related helper only. API: `PUT .../link`. Tests: `apps/api/test/daily-plan-record-link.test.ts`, `apps/web/src/pages/dailyPlanRecordLink.test.tsx`.
