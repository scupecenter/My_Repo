## Register timeline by person (R2-7, 2026-11-29)

### Added
- The timeline of any register with a "person" field: a "Group by person" option (`tlp` in the link, saved with saved views) puts the records under each person with their record count, how many of them are open today, and the peak overlap on a single day. Without grouping, the timeline stays as it was. It uses the same records the list shows (the user's rights and the filters as they are).
- `lib/timeline.ts`: `groupTimelineByPerson` (a pure function) with its tests, a component test in `RegisterTimelinePerson.test.tsx`, and EN/AR texts.
### Open
- No API, no migration, and no contract change. The default person-field choice per register in Settings is not built (the user chooses it in the view).
