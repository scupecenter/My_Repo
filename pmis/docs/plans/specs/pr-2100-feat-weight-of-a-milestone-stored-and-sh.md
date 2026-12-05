# PR 2100: weight of a milestone, stored and shown (carry of #440, D53b, migration 4383)

Status: built. Additive. Migration 4383 (mirror `db/sql/4383_milestone_weight.sql`), contract 0.15.4383.

## Problem
A task already has `counts_in_weight`, `weight_value` and `weight_group` (0109). A milestone had none, so the workflow editor could not say how much a milestone weighs in the project.

## Change
- `stage_definitions` gets `counts_in_weight` (default false), `weight_value` (0 to 100, default 0) and `weight_group` (same shape as the task group: up to 20 capitals, digits, `_` or `-`). Existing rows keep the defaults, so nothing changes for any site, report or dashboard.
- New function `admin_wf_milestone_weight` and route `PUT /workflow/versions/{version}/milestones/{milestone_code}/weight`. Needs `weights` edit (the right of the task weight), a reason, a step-up and If-Match. It works on a draft only; a published version answers 409 `invalid_transition`. The audit row `workflow_milestone_weight` holds before and after.
- `wfe_version_json` lists the three fields on each milestone, and `admin_wf_create_draft` copies them to a new draft. Both functions are patched in place from their stored text (idempotent, anchored, and they raise if the anchor is missing).
- Studio, milestone form: a card with "counts in weight", the value and the group, and a live total of the group (a total other than 100 is shown as a warning, not blocked).
- 6 new strings for the card, in EN and AR (the same 6 keys in both files).

## Decisions
- Store and show only. No progress calculation reads the weight. Using it is a separate decision.
- No new permission, no role change, no default change. No new table, so no `data_reset_plan` row.
- A group total other than 100 is a hint in the form, not a rule, because the owner has not decided how milestones and tasks share a group.

## Not done
- No use of the weight in progress, reports, dashboards or exports.
- No validation that a group sums to 100.

## Tests
`apps/api/test/sla-weight.test.ts`: refused outside a draft (409); a short reason is 422; a draft saves and the version lists the weight; a repeat with no change is 409; a user without `weights` edit gets 403; the next draft copies the weight. `apps/web/src/pages/studio.test.tsx` covers the card.
