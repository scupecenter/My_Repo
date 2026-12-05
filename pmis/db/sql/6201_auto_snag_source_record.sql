-- 6201_auto_snag_source_record (ML-02): an auto-created snag links back to the register record that raised it. Additive. No right, role, grant or table access change.
-- Mirror: db/sql/6201_auto_snag_source_record.sql (kept identical to prisma/migrations/6201_auto_snag_source_record/migration.sql).
--
-- WHY A NEW LINK AND NOT snags.register_entity_id. That column is the managed 1:1 link of the Quality register (Q234): it is unique, the final approval of a Quality
-- snag record creates and updates its snag through it, a voided record cancels it, and the snag read names the register 'quality'. The alert rule result_failed can
-- watch any register, so an auto snag must not claim that link (it would clash with the unique index and would be edited or cancelled by the Quality flow).
--
--   1. snags gains source_register_key and source_entity_id (both set or both empty; no unique index, one record may raise a snag on each failing run of another rule).
--   2. alert_auto_snag (1368) fills them from the record the rule selected. Everything else of the function is unchanged (same checks, same one snag per rule and record,
--      same audit row and notice). Existing auto snags stay without a source: the record was never stored on them (alert_rule_fires keeps rule and record id only).
ALTER TABLE snags
  ADD COLUMN IF NOT EXISTS source_register_key text,
  ADD COLUMN IF NOT EXISTS source_entity_id uuid;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'snags_source_pair' AND conrelid = 'public.snags'::regclass) THEN
    ALTER TABLE snags ADD CONSTRAINT snags_source_pair CHECK ((source_register_key IS NULL) = (source_entity_id IS NULL));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS snags_source_entity_idx ON snags (source_entity_id) WHERE source_entity_id IS NOT NULL;

DO $$
DECLARE def text; a1 text := 'found_by, raised_at, updated_at)'; a2 text := 'clock_timestamp(), clock_timestamp())';
BEGIN
  def := pg_get_functiondef('public.alert_auto_snag(uuid, uuid)'::regprocedure);
  IF position('source_entity_id' IN def) = 0 THEN
    IF position(a1 IN def) = 0 OR position(a2 IN def) = 0 THEN RAISE EXCEPTION 'alert_auto_snag: the snag insert anchor was not found'; END IF;
    def := replace(def, a1, 'found_by, raised_at, updated_at, source_register_key, source_entity_id)');
    def := replace(def, a2, 'clock_timestamp(), clock_timestamp(), rec.register_key, rec.entity_id)');
    EXECUTE def;
  END IF;
END $$;
