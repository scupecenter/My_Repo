# [DRAFT-SPEC] Field trip request: vehicle and/or advance at any plan step or visit

Status: spec only in this draft PR; the build follows on this branch.

## Agreed requirements (owner voice decisions 2026-11-28, relayed by the parent)
An engineer who fills data on a task, or whoever schedules the plan, can request a vehicle and/or a financial advance right there: either one alone or both, at any plan step or visit, not only from Procurement. One action opens the drafts in the Car Dispatcher and Financial Advances registers; the Car Dispatcher and the Finance Officer are notified. Later stages extend the same booking/advance instead of opening a new request each time.

- 16:37: advances and vehicle requests recur at many stages of a site's chain (assignment, execution, follow-up, handover); handle them without repeating at each stage.
- 16:43: the mechanism must work for three cases: (1) Procurement field assignments (already built, 0076: unchanged), (2) equipment installations, which have no assignment record, (3) ad-hoc visits (handover/receipt, inspection, post-install warranty, surprise visits, theft at a site), which have no record at all.
- 16:44: the engineer who fills data on a task must be able to add the request right there (a hidden/collapsible section), and the notification goes directly to the Car Dispatcher and the Finance Officer/advisor.
- 16:46: who may request = whoever holds data entry on that task per the responsibility matrix (civil team lead for civil, TE team lead for TE; above them the PM and the admin). No new permission rule: the matrix decides.
- 16:46: the request must be possible from ANY place: a reusable component (site, engineer, dates, reason, origin step as props) that any stage or form can embed; mostly used in plan steps.
- 16:47: the PRIMARY entry point is the Progress and Plan area: when a plan is scheduled (e.g. tomorrow's plan) and the engineer is picked, the request opens from the plan row. Links and relations between modules matter; record the plan link in the relations map.
- 16:48: keep both entry points, plan first, workflow/stage form second, site page third (ad-hoc, reason required).

## Design (approved direction, to build)
- One reusable web component "Vehicle / advance" (collapsed section) with props: site, engineer, dates, reason, origin step. Embedded in: the Daily Plan row (My Work > Daily Plan, tomorrow's plan first - the primary), the task data-entry form (second), the site page (third, ad-hoc, reason required from a list: installation, handover, inspection, warranty, surprise, theft, other).
- The action runs a generalized fa_open_drafts (0076): same transaction, idempotent, opens one draft car_dispatcher booking and/or draft individual financial advances with site, engineer, dates carried - the drafts are the request and flow through the registers' normal two-level approvals (Fleet Dispatcher, Finance Officer). Permission: the definer door checks the caller holds data entry on the origin task per the matrix (no new rule); created records stay drafts, so nothing is approved by the request itself.
- Links (additive nullable fields on both registers' booking/advance): visit_reason (list catalogue), origin_task_code (the plan step), field_trip_ref (one shared id per action, so the booking + advances of one trip are one trip and re-runs stay idempotent). procurement_record_id stays for case 1.
- "Already open, extend instead": before creating, the component shows what is already open for that engineer at that site (open advances as in the B4 tile, open bookings) and offers extend/top-up through fin_top_up / fleet_extend_booking instead of a new draft.
- Notifications: reuse the existing flow - a submitted register record already notifies the holders of the register's Matrix row level (register_assigned). Add a distinct trip_request title only if cheap.
- Read-only visibility everywhere: what is open per engineer and site (B4 tile population) shows in the component before any choice.

## Rules
Reuse existing mechanisms (fa_open_drafts, fin_top_up, fleet_extend_booking, the Matrix, register_assigned notifications); no AI features; no external BI; additive migrations only; no permission widening; EN/AR everywhere; one PR; migration and label numbers checked against main and open PRs right before the push; Docs line and Arabic changelog entry in the PR body (no CHANGELOG.md edit); API and web tests; relations-map row for the plan link.
