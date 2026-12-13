# AI stack: FORCE row level security on the audit and write tables (migration 9610)

The AI-stack tables audit_log_archive (1844), ai_write_keys and ai_write_requests (2020) were created with ENABLE ROW LEVEL SECURITY only. This migration adds FORCE, so the table owner is under the policies too. The patch is to_regclass-guarded: it is a no-op where a table is absent, so the same migration can ride each stacked PR and land once. No route, schema or permission change.
