-- 8003_record_rename (contract 0.15.8003): AH-55, rename a record (change its record code) as an explicit action.
-- Mirror: db/sql/8003_record_rename.sql (kept identical).
--
-- Why: a record code is an editable field, so a code could change through the generic edit — but there was no named
-- rename action: no duplicate check outside the Quality register, no explicit audit entry, and no button for it.
-- The rename is one action: the code changes, the version bumps, and the audit log carries 'register_record_rename'.
-- Links need no stored update: the Related panel reads the code live from the record (entity-related.service.ts),
-- so a rename shows in every link title at once. The stored linked_record_code column on quality_inspections
-- (0001_init) is dead — nothing reads it — and quality_inspections itself is dropped by U-18 (#2140, migration 3991);
-- it is left alone and dies with that table. No sync is added for a dead column on a dying table.
-- Rules: only a record in 'entry' (an approved record is corrected by a new version, as with any edit); the register
-- must define an active record_code field (reg_clean_data refuses unknown fields, so a code on a register without
-- the field would be dropped by the next edit); the caller needs the 'edit' grant; a reason is required; the new
-- code must differ and must not already be held by another non-voided record of the same register. Step-up is
-- required by the API (as for void and lock).

CREATE OR REPLACE FUNCTION reg_rename_record(p_record uuid, p_version int, p_new_code text, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.register_records%ROWTYPE; before jsonb; code text; other uuid;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  r := public.reg_lock(p_record, p_version);
  IF coalesce(btrim(p_reason), '') = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reason', 'required', 'A reason is required.')));
  END IF;
  code := btrim(p_new_code);
  IF coalesce(code, '') = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/new_code', 'required', 'A new record code is required.')));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = r.register_key AND f.code = 'record_code' AND f.is_active) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/new_code', 'not_applicable', 'This register has no record code to rename.')));
  END IF;
  IF r.state <> 'entry' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'A record can be renamed only while it is in entry (it is ' || r.state || '): create a new version to change an approved record.'));
  END IF;
  IF coalesce(r.data ->> 'record_code', '') = code THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/new_code', 'same_code', 'The new record code is the same as the current one.')));
  END IF;
  PERFORM public.reg_require_grant(r.register_key, r.region_id, 'edit');
  SELECT x.id INTO other FROM public.register_records x WHERE x.register_key = r.register_key AND x.entity_id <> r.entity_id AND x.state <> 'voided' AND x.data ->> 'record_code' = code LIMIT 1;
  IF other IS NOT NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/new_code', 'duplicate', 'This record code is already held by another record of this register.')));
  END IF;
  before := public.reg_snap(p_record);
  UPDATE public.register_records SET data = jsonb_set(data, '{record_code}', to_jsonb(code)), version = version + 1, updated_at = now() WHERE id = p_record;
  PERFORM public.reg_audit('register_record_rename', p_record, before, public.reg_snap(p_record), p_reason);
END $$;

DO $$
BEGIN
  ALTER FUNCTION reg_rename_record(uuid,int,text,text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION reg_rename_record(uuid,int,text,text) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION reg_rename_record(uuid,int,text,text) TO pmis_app;
  END IF;
END $$;
