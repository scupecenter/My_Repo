# Field-trip request prerequisites as switches (decX10, migration 1077, contract 0.15.1077)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

A site that has no approved procurement or no access request stays visible in the Plan page and the Create plan list, with a warning that says why. Only the field-trip request is blocked, as before.

## Covered
- Two switches in the existing Settings > My Work > Daily Plan (`daily_plan.settings.request_gate`: `procurement`, `access`), both on by default, so nothing changes until an admin switches one off.
- The request door `field_trip_request()` honours the switches. With both on, the 422 `procurement_pending` and `permit_missing` answers are the same as in 0825.
- `GET /field-trips/status` gains `blockers`; the sites of `GET /daily-plans/needs-action` gain `blockers`. The plan row shows a small warning mark next to the request dots; the Create plan list shows a chip per missing prerequisite. The hover text says why.
- `PUT /settings/daily-plan` accepts `request_gate` as an optional key (absent keeps the stored value). Existing clients are unaffected.

## Excluded
- No change to who may request, approve or see anything. No permission, role or visibility logic. The sites are never hidden.
- The third source and "why" column, the company short name, the per-region supervising engineer, the discipline mapping, the exploratory visit and access request kinds on the Requests button, and a relations screen are separate items and are not part of this change.

## Connections checked
- `field_trip_request()` (0825), `field_trip_status()` (0825), `dp_needs_action()` (0826), `dp_cfg()` and `admin_set_daily_plan_settings()` (0826) are patched in place with anchor checks. The two prerequisite tests are the same text as before, only gated.
- The helper `trip_blockers(site)` repeats the same two tests the door makes, so the warning and the 422 always agree.
- Web: `TripDots` (plan row), `CreatePlanDialog`, `DailyPlanSettings`; the mock of the settings follows the contract.
