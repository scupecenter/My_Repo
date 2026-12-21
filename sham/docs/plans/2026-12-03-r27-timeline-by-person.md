# Plan: register timeline grouped by person (R2-7)

1. `groupTimelineByPerson` in `lib/timeline.ts`: pure function over the `buildTimeline` model, with records, open today and peak overlap per person.
2. Register timeline: Group by person picker, shown only when the register has a date field and a person field; the choice rides the URL (`tlp`) and saved views.
3. Tests: `timeline.test.ts`, `RegisterTimelinePerson.test.tsx`.
4. Not in this change: a per-register default person field; workload by approval holder.
