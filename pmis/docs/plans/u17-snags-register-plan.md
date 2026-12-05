# U-17 plan
1. 4816 severity catalogue, blueprint, parity (this change).
2. Register row, fields, matrix cells, grants.
3. Data copy with parity test, then photos and types.
4. Level engine approval; switch routes and screens; retire old tables.

## Step 5: snag types as record types, photo slots (migration 4838)
Functions and a view only; test in `u17-snags-register.test.ts` (DB, CI). Next: photo files into the documents system, then level-engine approval, then the route and screen switch.

## Step 6: approval votes (migration 4839)
Three functions; test in `u17-snags-register.test.ts` (DB, CI). Next: photo files, then the route and screen switch.

## Step 7: photo files (migration 4840)
One view and one function; test in `u17-snags-register.test.ts` (DB, CI). Next: the route and screen switch, off by default.

## Step 8: approval through the snag rules (migration 4841)
One function and the register service call; test in `u17-snags-register.test.ts` (DB, CI). Switch-on (enabled flag, parity checks of steps 4 to 7 empty) is the owner's call and is not part of this step.

## Step 9: the switch, off by default (migration 7113)
Readiness gate and the audited, parity-gated switch door; tests in `u17-snags-register.test.ts` (DB, CI). The register ships off; switch-on is the owner's run of copy + votes copy + the door. Remaining after this: the old snag tables retire in a later reviewed change.
