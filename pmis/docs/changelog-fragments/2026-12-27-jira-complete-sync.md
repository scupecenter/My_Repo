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
