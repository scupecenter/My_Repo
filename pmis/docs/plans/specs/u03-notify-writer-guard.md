# U-03: one writer for notifications (step 1, the guard)

## Scope
- `tools/checks/check-notify-writer.sh` fails CI when a migration (db/sql) inserts into `notifications` directly. The one door is `notify()` (migration 1097), behind the policy gate (0530) and the personal layer (0583).
- `tools/checks/notify-writer-baseline.txt` lists the 56 files that wrote directly when the guard was added (81 statements). The list is frozen legacy (applied migrations are not edited, so it does not shrink); a new file cannot be added.
- A deliberate direct insert in a new migration carries `-- notify-direct-ok: <reason>` and is reviewed by hand.
- Not yet wired as a CI step in this carrier: the script and its seeded-tree test land first; wiring it into CI needs the baseline re-audited against current main.

## Excluded
- No SQL change, no new table, role, grant, key or permission. Conversion of callers is ENG-24 (#1943); the recipient resolver functions are #2030.

## Rollout
Check only. Existing migrations are unchanged, so nothing runs differently in any environment.
