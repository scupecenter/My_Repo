# Spec: locks row and follows from the catalogue (FR-6 step 4, and the follows half of step 1)

From the FR-6 spec (follows, tags, locks, activity). Stacked on the column locks (#1511, on the FR stack). Merge order: the FR stack, then #2234 (record locks on main), then this PR.

- Migration 4002 adds the word `locks` to the feature list of `entity_features` and five catalogue rows (site, company, task, snag, document; store `record_locks`). They are display and naming rows. They are not read by the lock guard: `locks.records` (1116) stays the only switch.
- `x_follow()` checks the kind against an active `follows` row. Same two kinds, same read rule, same messages. `x_unfollow()` has no gate.
- Web: the Entity features dialog shows a note on a locks row that it is a catalogue entry only. Mocks, EN and AR keys.
- Tests: the lock rows exist for the five kinds and a hidden row does not change the setting; hiding `site_follows` stops a new follow (422), keeps the 404 rule, and unfollowing still works.
- Not in scope: a read rule for a new kind of follow, lock activation (needs the owner's decision on the table in #1511), any change of right, role or grant.
