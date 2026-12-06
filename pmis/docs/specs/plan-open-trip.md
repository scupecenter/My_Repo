# The open field trip as a Create-plan source, and the remaining request kinds on the plan row

Migration 1078, contract 0.15.1078. decX10 remainder of the owner decisions of 2026-11-28 (the integrated plan/requests proposal, item 2: "we add a third source: the sites with an open field trip"; and 17:24: "from the plan, creating a request opens a draft by its kind - access, assignment, visit").

## What changes

1. **`dp_needs_action` (the Create-plan door) gains the third source.** A site with an open field trip is listed even when its work is completed and it has no open problem, and each candidate's `why` gains the reason `open_trip`. A field trip is open while any of its records is unfinished, on the 0824 definitions and the same latest-version read (`DISTINCT ON (entity_id) ... ORDER BY version_no DESC`):
   - a trip-linked Car Dispatcher booking whose `booking_state` is not `returned` and not `cancelled`;
   - a trip-linked Financial Advances record whose `advance_state` is not `settled`, `closed` or `cancelled`;
   - a trip-linked Site Requests record still waiting for a decision (neither `approved` nor `rejected`; a voided record never counts). A waiting request holds the site in the list; an ongoing trip is carried by the vehicle and advance legs, so an approved access permit does not hold the site forever.

   The site leaves the list the moment the trip's records finish. Everything else of the door is unchanged: the entry gate (`dp_require_entry`), the region filter, cancelled sites never appear, and the discipline default stays a view default, never a permission.

2. **The plan row's request entry opens the remaining request kinds.** The field-trip section (the plan row's Requests button, the task form and the site page) gains two links, Access permit and Exploratory visit, that open a **new Site Requests record** (`/registers/permits_hse?record=new&from=trip&site=…&site_code=…&kind=…`) with the site and the `request_kind` prefilled, in the register's own form - the A10 shortage prefill pattern. Nothing is saved until the person submits, and the register's own entry rights gate the create. The vehicle / advance / assignment-letter drafts of 0824-0825 are untouched.

## What does not change

- No permission, visibility or approval-path change anywhere. The new source is a read over records the caller's region already authorizes; the new links open a form the register already gates.
- No new setting: the source is always on, like the open-work and open-problem sources.
- No new register, table or notification kind.

## Overlap

#1396 (migration 1077) also re-creates `dp_needs_action` (it adds `blockers`). Whichever lands second must re-create the function with both changes; the anchor check of 1078 (the 0826 `open_problem` shape) raises if the function it finds is not the one on main.
