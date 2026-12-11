## Record locks UI

### تعديل
- The record lock buttons and badges are on the site, company, task, snag and document screens (migration 10200, contract 0.15.10200): lock and unlock with a reason and step-up, the badge visible to everyone, the button for a System Admin or anyone holding an administer grant (the database decides the exact scope-admin right).
- The central open-locks list (Settings > Registers > Locks, System Admin) lists every open lock with its kind, target, reason, who locked it and when, filterable by kind; site and company rows link to their record.
- Break-glass: anyone may ask a System Admin to unlock a locked record (`POST /entity-locks/unlock-requests`, one open request per record); a System Admin approves or denies it in the central list (step-up; an approval unlocks through the single lock writer). The request and the decision are audited.
- An edit that opens on a locked record shows the lock banner; a refused save keeps its draft.
- The PMO freeze hooks: an approved baseline freezes at once and a recorded gate decision locks at once, through re-runnable triggers that attach when the PMO tables exist; a freeze that cannot be stored is skipped and audited, never raised.
- No new setting, no permission change.
