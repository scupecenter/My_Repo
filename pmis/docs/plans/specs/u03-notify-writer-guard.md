# U-03: one writer for notifications (step 1, the guard)

## Scope
- `tools/checks/check-notify-writer.sh` fails CI when a migration (db/sql) inserts into `notifications` directly. The one door is `notify()` (migration 1097), behind the policy gate (0530) and the personal layer (0583).
- `tools/checks/notify-writer-baseline.txt` lists the 56 files that wrote directly when the guard was added (81 statements). The list only shrinks: a converted file must be removed from it, and a new file cannot be added.
- A deliberate direct insert in a new migration carries `-- notify-direct-ok: <reason>` and is reviewed by hand.
- CI step added next to the mirror check.

## Excluded
- No SQL change, no new table, role, grant, key or permission. Conversion of the 56 files (batches by module, each with a same-users-same-rows test) and the recipient resolver functions come in the next U-03 PRs.

## Rollout
Check only. Existing migrations are unchanged, so nothing runs differently in any environment.
