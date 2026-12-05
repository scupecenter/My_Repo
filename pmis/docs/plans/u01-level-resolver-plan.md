# Plan: U-01 one approval level resolver

Source: docs/plans/specs/fr7-approval-levels-phase-plan.md.

| Phase | What | State in this branch |
|---|---|---|
| 2 | `level_engine_resolve`, `GET /matrix/levels/resolve`, parity test | built (migration 3913) |
| 3 | snag kind in the same function | built (migration 3913) |
| 4 | setting `levels.use_resolver` (default off); wf_is_eligible, reg_is_eligible and qc_snag_is_eligible read through `level_engine_people` when on | built (migration 3914) |
| 5 | edit the rule of a row's approve level from Settings > Workflow > Approval levels, through the existing `PATCH /matrix` | built (web only) |
| 6 | who can act for one record, with links to the existing claim (record page) and cover (Delegation) doors | built (web only) |

Migration range 3913-3949 (3911 and 3912 belong to Unified Layout).

New names: setting key levels.use_resolver; functions level_engine_people, level_engine_resolve, level_use_resolver, level_resolver_setting_json, admin_set_level_resolver; audit action level_resolver_switch; routes GET /matrix/levels/resolve, GET and PUT /matrix/levels/resolver. No new table, role or permission key.
