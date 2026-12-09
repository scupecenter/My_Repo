-- 1540_wh_stores (WH-10, stores part 1; contract 0.15.1540): a store (a physical warehouse or yard) of a region. Configuration only in this step: no stock moves
-- through a store yet (per-store stock, reservations and the pick list are the next steps and stack on this table).
-- Mirror: db/sql/1540_wh_stores.sql (kept identical).
--   Table wh_stores (code unique, names EN/AR, region, is_active, version). RLS: read by region; written only by admin_save_store (System Admin or a delegate of
--   warehouse_items.edit for all regions, a reason, audited, versioned). A store is never deleted, only switched off. data_reset_plan() is patched in place (KEEP).
-- GRANT BLOCK: EXECUTE on the new functions admin_save_store and wh_stores_list for pmis_app only (same settings door and role as
-- admin_save_reorder_limit); table grants: SELECT/INSERT/UPDATE to pmis_definer, nothing to pmis_app or sham_app (reads go through wh_stores_list), SELECT/UPDATE to pmis_reset_owner.

CREATE TABLE wh_stores (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code       TEXT NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,29}$'),
  name_en    TEXT NOT NULL CHECK (char_length(btrim(name_en)) BETWEEN 1 AND 120),
  name_ar    TEXT CHECK (name_ar IS NULL OR char_length(btrim(name_ar)) BETWEEN 1 AND 120),
  region_id  INTEGER NOT NULL REFERENCES regions (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  is_active  BOOLEAN NOT NULL DEFAULT true,
  version    INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_by UUID
);
CREATE UNIQUE INDEX wh_stores_code_uq ON wh_stores (upper(code));
CREATE INDEX wh_stores_region_idx ON wh_stores (region_id);
COMMENT ON TABLE wh_stores IS 'A store of a region (WH-10, 1540). Configuration: written only by admin_save_store. Never deleted, only switched off.';

ALTER TABLE wh_stores ENABLE ROW LEVEL SECURITY;
ALTER TABLE wh_stores FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON wh_stores FOR SELECT USING (app_region_read(false, region_id));
CREATE POLICY rls_seed_write ON wh_stores FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
GRANT SELECT, INSERT, UPDATE ON wh_stores TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON wh_stores FROM pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE ALL ON wh_stores FROM sham_app;
  END IF;
END $$;

-- Create (p_id NULL) or change a store.
CREATE OR REPLACE FUNCTION admin_save_store(p_id uuid, p_code text, p_name_en text, p_name_ar text, p_region integer, p_active boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v public.wh_stores%ROWTYPE; before jsonb; errs jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.calc_require_admin('warehouse_items', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_code IS NULL OR p_code !~ '^[A-Za-z0-9][A-Za-z0-9_-]{0,29}$' THEN errs := errs || public.reg_err_item('/code', 'invalid', 'Letters, digits, - and _, up to 30.'); END IF;
  IF p_name_en IS NULL OR char_length(btrim(p_name_en)) NOT BETWEEN 1 AND 120 THEN errs := errs || public.reg_err_item('/name_en', 'invalid', 'One to 120 characters.'); END IF;
  IF p_name_ar IS NOT NULL AND char_length(btrim(p_name_ar)) NOT BETWEEN 1 AND 120 THEN errs := errs || public.reg_err_item('/name_ar', 'invalid', 'One to 120 characters, or empty.'); END IF;
  IF NOT EXISTS (SELECT 1 FROM public.regions r WHERE r.id = p_region) THEN errs := errs || public.reg_err_item('/region_id', 'unknown_region', 'Unknown region.'); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  IF EXISTS (SELECT 1 FROM public.wh_stores s WHERE upper(s.code) = upper(p_code) AND s.id IS DISTINCT FROM p_id) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/code', 'duplicate', 'This code is used by another store.')));
  END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.wh_stores (code, name_en, name_ar, region_id, is_active, updated_by)
    VALUES (upper(p_code), btrim(p_name_en), nullif(btrim(p_name_ar), ''), p_region, coalesce(p_active, true), public.app_actor()) RETURNING * INTO v;
    PERFORM public.log_audit_write('wh_store_create', 'wh_store', v.id::text, NULL, to_jsonb(v), p_reason);
  ELSE
    SELECT * INTO v FROM public.wh_stores WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Unknown store.')); END IF;
    IF p_version IS NOT NULL AND p_version <> v.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
    before := to_jsonb(v);
    UPDATE public.wh_stores SET code = upper(p_code), name_en = btrim(p_name_en), name_ar = nullif(btrim(p_name_ar), ''), region_id = p_region,
      is_active = coalesce(p_active, is_active), version = version + 1, updated_at = now(), updated_by = public.app_actor() WHERE id = p_id RETURNING * INTO v;
    PERFORM public.log_audit_write('wh_store_update', 'wh_store', v.id::text, before, to_jsonb(v), p_reason);
  END IF;
  RETURN to_jsonb(v);
END $$;

-- The stores the caller may read (RLS app_region_read stays the row gate; a signed-in actor is required). The table itself is definer-only.
CREATE OR REPLACE FUNCTION wh_stores_list(p_all boolean DEFAULT false) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id::text, 'code', s.code, 'name_en', s.name_en, 'name_ar', s.name_ar, 'region_id', s.region_id, 'is_active', s.is_active, 'version', s.version) ORDER BY s.code COLLATE "C")
                   FROM public.wh_stores s WHERE coalesce(p_all, false) OR s.is_active), '[]'::jsonb);
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''wh_stores''' IN def) = 0 THEN
    IF position('''warehouse_region_vendors''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''warehouse_region_vendors''', '''warehouse_region_vendors'', ''wh_stores''');
  END IF;
  EXECUTE def;
END $$;
GRANT SELECT, UPDATE ON public.wh_stores TO pmis_reset_owner;

-- GRANT BLOCK
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['admin_save_store(uuid,text,text,text,integer,boolean,text,integer)', 'wh_stores_list(boolean)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f); END IF;
  END LOOP;
END $$;
