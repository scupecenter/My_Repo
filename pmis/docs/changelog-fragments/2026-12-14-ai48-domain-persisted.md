# AI domain persisted completion

AI-06.02 AI-06.03 AI-06.06 AI-08.02 AI-08.03 AI-08.04 AI-08.05 AI-09.01 AI-09.03 AI-09.05 AI-10.02: stored hierarchical settings, scoped records with links/events/audit, notification outbox with DLQ, background trigger tick, real permission-grid checks with server-derived scope, typed surface in place, acceptance/integration/RLS tests. No request-body scope or permissions are trusted.

The ai48 core itself has one owner: migration 12081 in #3916 (which also seeds `ai48.domain`); the duplicate 12043 copy was removed from this carrier.
