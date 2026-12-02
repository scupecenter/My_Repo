# Plan: U-01 one approval level resolver

Source: docs/plans/specs/fr7-approval-levels-phase-plan.md.

| Phase | What | State in this branch |
|---|---|---|
| 2 | `level_engine_resolve`, `GET /matrix/levels/resolve`, parity test | built (migration 3913) |
| 3 | snag kind in the same function | built (migration 3913) |
| 4 | setting `levels.use_resolver` (default off), paths call the resolver one at a time | follows in this PR |
| 5 | edit the rule from the screen through the existing Matrix save | follows in this PR |
| 6 | claim, delegate and cover from the screen through the existing actions | follows in this PR |

Migration range 3913-3949 (3911 and 3912 belong to Unified Layout).
