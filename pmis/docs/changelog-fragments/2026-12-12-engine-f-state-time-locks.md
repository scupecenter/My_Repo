# Engine F: state/approval + time/scheduler/calendar/locks (10920, 0.15.10920)

One decision record and inbox over the existing quorum tables, quorum hook into workflow approvals, every consumer tick registered once in the scheduler registry, cal_* consumer wrappers, entity_lock_state/guard over the one lock store, one ETag convention. Off by default (`approvals.engine`). Spec: `docs/specs/engine-f-state-time-locks.md`.
