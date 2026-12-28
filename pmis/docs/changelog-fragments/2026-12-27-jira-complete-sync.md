# Jira complete sync (items 260-265)

Manual push, scheduled sync and create-from-local now share one real Jira
REST API v3 executor (full fields, ADF, field mapping, comments, worklogs,
issue links, attachments, delete/archive, visible transition failure).
Create-from-local is idempotent and binds the returned Jira key on the link.
Pull is paginated with the full semantic field set, applies onto the local
entity under the declared conflict policy, and keeps the legacy issue-mirror
read inside the same engine. Local changes derive the outbound payload via
triggers into automation_event_outbox. Multiple projects, a general field
mapping from Settings, a connection test proving project/issue read, create,
transition and webhook, and retry/backoff/dead-letter with a delivery record
complete the activation-only surface. Multiple projects are edited on the
Settings screen itself (add/edit/remove, per-project mapping, direction
and conflict policy). Migration 9999992 (renumbered from 9999991, which
belongs to #3451). Jira stays off by default.

Independent audit repair: the activation proof now fingerprints the full
project/map/webhook/direction identity and the generic connector
save/test/enable doors can no longer bypass it; already-in-status is a
successful transition, retried comments/worklogs/links/attachments dedupe
by content, archive uses the bulk endpoint, idempotency labels are hashed,
typed field mapping round-trips inbound and is applied locally, the mirror
gains a sync-link foreign key kept current by trigger, comment/worklog/link
deletions no longer pause a link, outbound/project-mismatched inbound is
refused, import and webhook registration cover every configured project,
deleting the connection also deletes the framework mirror, and idempotent
REST calls retry 429/5xx honouring Retry-After over the pinned transport.

Package-18 audit repair: the old `jira.enabled` system-values surface
(7230 keys in the settings registry, stored values and catalogue, plus its
Arabic/English labels) is deleted, leaving Settings > External integrations
as the one Jira surface. First activation now backfills each inbound
project in full on its first sync pass (every issue, Cloud nextPageToken
or Data Center startAt pagination, no updated-window and no per-run cap),
marked done per project and base URL only when every page and apply
succeeded; the status door and the Settings screen show pending/done per
project in Arabic and English. A newly added project or a changed base
URL backfills again; deleting the connection resets it.

Frozen-criterion repair: an inbound issue with no pre-existing link now
applies onto its mirror link (entity_type `jira_issue`, inbound only, mirror
foreign key set, adopted when a real local entity is linked later) instead
of being noted unlinked and dropped. The pull lookback is anchored on a
per-project watermark (start of the last fully drained pull, server-only
`_jira_pull_state`) minus the overlap window, and the per-run cap counts
only records actually processed, so downtime beyond the window and a cap
stopping mid-span can no longer drop issues; an undrained pass leaves the
watermark unadvanced and the next pass re-scans the same span. The dead
Connect Mobile Jira exports, their static mobile-summary endpoint and the
unread `jira.provider` settings-registry row are deleted.
