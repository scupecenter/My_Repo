# Record lock links

How a lock or unlock reaches the people of the record and where the event is anchored (migration 10202, item #1507).

## Notifications (م-10, D5)

A lock or unlock notifies the record's followers and assignee, through the existing `followed_change` kind — no new notification
type. The notice is sent by `record_lock_notify`, which `ent_lock_set` calls after the audit row, so every lock and unlock notifies
exactly once. The policy, channel, dedupe and quiet-time layers of the notify pipeline govern the notice, and a personal opt-out is
respected there.

Recipients:

- Site: the site's followers (the `watches` table), minus the actor.
- Task: the site's followers (the task's `site_id`). A task has no single holder: the holder is derived per workflow level, so the
  site's followers are the resolvable audience.
- Snag: the snag's `found_by`, `fixed_by` and `approved_by`, minus the actor.
- Document: the site's followers through the document slot's `site_id`.
- Company: nobody on main — no followers or assignee exist for a company yet.
- PMO object (project, baseline, gate, benefit, contract, risk): the System Admins, the resolvable audience of the portfolio board
  on main (P4-6); the notice switches to the board members when the board lands.

The gate is `locks.records.notify_followers`, default ON; when the setting is absent (before L4-1 lands it) the notice stays on. A
notice never breaks the lock: a failure inside `record_lock_notify` is audited as `entity_lock_notify_failed` and answered -1, and
the lock with its own audit row stands.

Links (the site's own patterns): a site links to itself, a task to `/sites/<site>?task=<id>`, a snag to
`/sites/<site>?tab=snags&snag=<id>`, a document to `/sites/<site>?tab=documents&doc=<slot>`, a company to `/companies/<id>`. A PMO
object has no board page on main yet, so its link is empty until #3870 lands.

## Activity anchoring (م-2)

The event is anchored to the record's existing activity timeline where one exists, and always to the audit log: every lock and unlock
is written there by `ent_lock_set` (`entity_lock`, `entity_unlock`), and every unlock request and decision by
`record_lock_unlock_request`. `GET /entity-locks/events` reads them back through `log_audit_read`, so the B4 scope is enforced by
the database and no second store exists. The `LockEvents` component shows the filtered lock-only view: a "Locks" subsection of the
site activity tab, the task drawer's history section, the company page, and each snag (shown only when there are events). Documents
are covered by the central open-locks list.

## The central list history tab (stacking with L4-2)

L4-2's central open-locks list (`pages/settings/RecordLocks.tsx`) does not exist on main, so this PR cannot add its history tab
itself. When stacking L4-3 on L4-2, the merge agent applies this patch to `RecordLocks.tsx`:

```tsx
// imports: add LockEvents to the EntityLocks import.
import { LockEvents } from '@/components/EntityLocks';
// state: add const [historyId, setHistoryId] = useState<OpenLock | null>(null);
// in the rows table, next to the unlock button:
{mayManage && <button className="btn px-2 py-0.5 text-xs" data-testid={`record-lock-history-${l.id}`} onClick={() => setHistoryId(l)}>{t('record_locks.events_title')}</button>}
// after the table:
{historyId && <section className="space-y-2" data-testid="record-lock-history" aria-label={t('record_locks.events_title')}>
  <h3 className="text-sm font-semibold">{t('record_locks.events_title')}</h3>
  <LockEvents kind={historyId.kind as RecordLockKind} id={historyId.target_id} testid="record-lock-history-events" />
</section>}
```

## Data reset

No table is added, so nothing is added to the data reset plan.
