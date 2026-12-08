## security: bi_feed_audit_read refuses an unsigned session (migration 9462)

### أمان
- `bi_feed_audit_read()` (1701) wrote a feed-read audit row for any session. It now refuses up front unless a signed-in person calls it (log_audit_write already refused without an actor; a signed job, even bi_feed, cannot write the audit row). Tighten-only: same audit row, same owner and grants. The feed's own reads run as the token owner, so they are unchanged. Mirror `db/sql/9462_bi_feed_audit_gate.sql` identical to the prisma migration.
