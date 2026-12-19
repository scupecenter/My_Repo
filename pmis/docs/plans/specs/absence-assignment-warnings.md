# TRG-PROP-5: an absence warns at assignment

Source: the triggers review (2026-12-02, gap C.5, decision E.3). Reassignment, notifications and the me screens already read absences; assigning a task, a daily plan row or a booking did not. An assigner could hand work to a person who is away and find out later.

## What ships

Additive and off by default (`ui.features` section `assignment_warnings`, switch `absence`, Settings > Interface, EN/AR). No new table, no grant, no role, no permission key.

- `absence_assignment_warnings(user, from, to)`: the advisory warnings of a proposed assignment. `{enabled, warnings}`; a warning is `{kind: 'absent', from_date, to_date, overlap_from, overlap_to, message}`. A null end means one day; both null mean today. Read only, SECURITY DEFINER with the actor check, granted like the read doors of 139.
- Visibility is the one the rest of the system already uses: an absence is named only when the caller may read it through `rsn_visible_absences()` (own, or the people the caller leads; a System Admin leads every region). An assigner who may not read the person's absences gets an empty list and learns nothing.
- New path `GET /absences/assignment-warning?user_id=&from_date=&to_date=` (contract 0.15.4120).
- The warning is shown, and never blocks, in the three places a person is picked for work: the cover dialog of a task reassignment (`/absences`), the daily plan row editor, and the car dispatcher booking drawer (engineer and dates). Same amber advisory shape as the save warnings of 1626.

## Out of scope

Blocking an assignment, changing a booking state, notifying the absent person, and the calendar feed kinds (TRG-PROP-6, separate row).
