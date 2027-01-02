## Database security tests: the runner and the expectations

### Changed
- The test runner `tests/db-security/run.mjs` now applies all migration folders (it used to ignore those starting with number 1000 and above) and runs each migration inside a single transaction as Prisma does, so building the test database completes on the main branch.
- Updated the expectations of seven old cases (NL-31, SCR-27, DR-16, DR-20, DR-21, DR-26 and DR-31) to the current functions and counts; and no change to any permission or policy.
- Cases UB-05 and UB-08 call `admin_set_ui_identity` with five parameters (from PR #2935).

### Open
- Three cases still fail deliberately: RL-INV-01, RL-INV-05 and RL-INV-06 (tables without RLS and the review list), which is a separate design decision.
