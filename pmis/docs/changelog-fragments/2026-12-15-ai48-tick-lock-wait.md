# AI trigger tick lock wait

Migration 12231: `ai48_trigger_tick` now waits (bounded, 30s) for a concurrent tick instead of returning `escalated: 0, locked: true` and silently skipping its escalation pass. Parallel persisted-core tests and overlapping job runs serialize; a lock timeout fails the run so the next scheduled tick retries.
