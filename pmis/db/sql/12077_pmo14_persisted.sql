-- 12077_pmo14_persisted: PMO missing-features completion (14 items) over the
-- ai48 persisted core (sole owner 12081 in #3916; core already on main): hierarchical stored
-- settings (ai48.pmo14), scoped records with links/events/audit, notification
-- outbox and trigger tick. No new table and no new permission key: item
-- modules map to the real grid (risks/audit/sites/rf_design/library/quality).
-- Idempotent guard index for pmo14 record lookups by item and status.
CREATE INDEX IF NOT EXISTS ai48_records_item_status_idx
  ON public.ai48_records (item_code, status, updated_at DESC)
  WHERE deleted_at IS NULL;
COMMENT ON INDEX public.ai48_records_item_status_idx IS
  'pmo14 completion: APPROVED-04/08/16/18/25/33/34/35, AI-06.01/06.04/06.05, AI-08.01, PLC-072/073 record lookup';
