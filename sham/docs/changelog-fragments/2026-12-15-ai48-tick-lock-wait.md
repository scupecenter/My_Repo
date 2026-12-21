# AI trigger tick lock wait

Migration 12235 (renumbered 2026-12-16 from 12233, site_sign_logistics keeper in #2506; earlier renumbered from 12231 after #2610 took 12231/12232 on main): `ai48_trigger_tick` now waits (bounded, 30s) for a concurrent tick instead of returning `escalated: 0, locked: true` and silently skipping its escalation pass. Parallel persisted-core tests and overlapping job runs serialize; a lock timeout fails the run so the next scheduled tick retries.

The same migration also late-binds the guarded `ai48_settings_save` (first-create advisory lock) and `ai48_settings_rollback` (server-derived user/global layer, never a client-supplied `scope_id`) from 12042: the persisted-core copies applying after 12042 (12044..12231) had redefined both without those guards, so another user's settings history could be rolled back into the caller's layer. 12235 applies after all of them and restores the guarded definitions as the final binding.
