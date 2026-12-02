-- 4135_daily_plan_record_link: links and relations gap 16, a daily-plan row can carry a typed link to one register record of its own site.
-- Mirror: db/sql/4135_daily_plan_record_link.sql (kept byte-identical).
--
-- Additive and OFF by default.
--   * daily_plan_rows gets two nullable columns: linked_register_key (the register) and linked_entity_id (the logical record, register_records.entity_id, as document_slots.register_entity_id does).
--     Both set or both empty. No existing row changes, so there is no existing data to check; every old row stays unlinked.
--   * The link is limited to the site of the row: the record must be a current record of an enabled register with the same site and region as the row. A record of another site is refused.
--   * ui.features gets the section daily_plan_link with one switch, record_link (false). While it is off the door refuses to set a link (422 link_disabled); clearing a link is always allowed.
--   * dp_save_row() takes linked_register_key and linked_entity_id (both, or both null). dp_row_json() returns record_link {register_key, entity_id, label, href}; the label only to a person who is in
--     scope of the register module and region, never the record data. dp_audit_row() carries both fields, so a change is audited with before and after.
--   * Nothing is blocked and no record is changed. Functions are patched in place by text anchor (idempotent, they stop loudly if the text differs).

SELECT set_config('app.region_ids', '*', true);

ALTER TABLE daily_plan_rows ADD COLUMN IF NOT EXISTS linked_register_key text REFERENCES register_definitions (register_key) ON UPDATE CASCADE;
ALTER TABLE daily_plan_rows ADD COLUMN IF NOT EXISTS linked_entity_id uuid;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'daily_plan_rows_record_link_both') THEN
    ALTER TABLE daily_plan_rows ADD CONSTRAINT daily_plan_rows_record_link_both CHECK ((linked_register_key IS NULL) = (linked_entity_id IS NULL));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS daily_plan_rows_record_link_idx ON daily_plan_rows (linked_entity_id) WHERE linked_entity_id IS NOT NULL;

CREATE OR REPLACE FUNCTION daily_plan_link_on() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT (s.value #>> ARRAY['sections', 'daily_plan_link', 'record_link'])::boolean FROM public.settings s WHERE s.key = 'ui.features'), false)
$$;

DO $$
DECLARE
  def text;
  seed_marker text := '"calendar_feed": {';
  seed_add text := '"daily_plan_link": {"record_link": false}, ';
  list_marker text := '''calendar_feed'', ';
  list_add text := '''calendar_feed'', ''daily_plan_link'', ';
  block_marker text := '  s := p_sections -> ''calendar_feed'';';
  block_add text := $blk$  s := p_sections -> 'daily_plan_link';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/daily_plan_link', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('record_link') THEN errs := errs || public.reg_err_item('/sections/daily_plan_link/' || kk, 'unknown_key', 'Unknown key.');
        ELSIF jsonb_typeof(s -> kk) <> 'boolean' THEN errs := errs || public.reg_err_item('/sections/daily_plan_link/' || kk, 'invalid', 'true or false.'); END IF;
      END LOOP;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"daily_plan_link"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no calendar_feed section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;
  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/daily_plan_link' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no calendar_feed block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;


-- dp_save_row: the two keys, the checks and the stored columns.
DO $$
DECLARE
  def text;
  keys_old text := $q$'assignee_user_id', 'company_party_id') THEN errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.'); END IF;$q$;
  keys_new text := $q$'assignee_user_id', 'company_party_id', 'linked_register_key', 'linked_entity_id') THEN errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.'); END IF;$q$;
  decl_old text := $q$passg uuid; pcomp uuid;$q$;
  decl_new text := $q$passg uuid; pcomp uuid; plk text; ple uuid;$q$;
  chk_old text := $q$  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;

  INSERT INTO public.daily_plan_rows (plan_id, region_id, site_id, origin, overrides, reason, remark, plan_type, plan_type_other, assignee_user_id, company_party_id, updated_by, updated_at)$q$;
  chk_add text := $q$  -- 4135 (gap 16): the typed link to a record of the same site. Both keys together, or both null to clear. Setting needs the switch daily_plan_link.record_link.
  plk := old.linked_register_key; ple := old.linked_entity_id;
  IF p_body ? 'linked_register_key' OR p_body ? 'linked_entity_id' THEN
    IF NOT (p_body ? 'linked_register_key' AND p_body ? 'linked_entity_id') THEN
      errs := errs || public.reg_err_item('/linked_entity_id', 'invalid', 'Send linked_register_key and linked_entity_id together.');
    ELSIF jsonb_typeof(p_body -> 'linked_register_key') = 'null' AND jsonb_typeof(p_body -> 'linked_entity_id') = 'null' THEN
      plk := NULL; ple := NULL;
    ELSIF NOT public.daily_plan_link_on() THEN
      errs := errs || public.reg_err_item('/linked_entity_id', 'link_disabled', 'The record link of the daily plan is switched off (Settings > Interface).');
    ELSE
      plk := p_body ->> 'linked_register_key';
      BEGIN ple := (p_body ->> 'linked_entity_id')::uuid; EXCEPTION WHEN others THEN ple := NULL; END;
      IF plk IS NULL OR ple IS NULL OR NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = plk AND d.is_active AND d.enabled) THEN
        errs := errs || public.reg_err_item('/linked_register_key', 'invalid', 'An active, enabled register and the id of one of its records.');
      ELSIF NOT public.reg_user_in_scope(public.app_actor(), p_region, public.reg_module(plk)) THEN
        errs := errs || public.reg_err_item('/linked_register_key', 'forbidden', 'You cannot see this register in this region.');
      ELSIF NOT EXISTS (SELECT 1 FROM public.register_records r WHERE r.entity_id = ple AND r.register_key = plk AND r.is_current AND NOT r.is_global AND r.site_id = p_site AND r.region_id = p_region) THEN
        errs := errs || public.reg_err_item('/linked_entity_id', 'not_found', 'A current record of this register at the same site as the row.');
      END IF;
    END IF;
  END IF;
$q$;
  ins_old text := $q$company_party_id, updated_by, updated_at)
  VALUES (p.id, p_region, p_site, coalesce(old.origin, 'auto'), ov,$q$;
  ins_new text := $q$company_party_id, linked_register_key, linked_entity_id, updated_by, updated_at)
  VALUES (p.id, p_region, p_site, coalesce(old.origin, 'auto'), ov,$q$;
  val_old text := $q$ptype, pother, passg, pcomp, public.app_actor(), clock_timestamp())$q$;
  val_new text := $q$ptype, pother, passg, pcomp, plk, ple, public.app_actor(), clock_timestamp())$q$;
  upd_old text := $q$company_party_id = EXCLUDED.company_party_id,
    updated_by = EXCLUDED.updated_by$q$;
  upd_new text := $q$company_party_id = EXCLUDED.company_party_id, linked_register_key = EXCLUDED.linked_register_key, linked_entity_id = EXCLUDED.linked_entity_id,
    updated_by = EXCLUDED.updated_by$q$;
BEGIN
  def := pg_get_functiondef('public.dp_save_row(integer,date,uuid,jsonb,integer)'::regprocedure);
  IF position('linked_entity_id' IN def) = 0 THEN
    IF position(keys_old IN def) = 0 OR position(decl_old IN def) = 0 OR position(chk_old IN def) = 0 OR position(ins_old IN def) = 0 OR position(val_old IN def) = 0 OR position(upd_old IN def) = 0 THEN
      RAISE EXCEPTION 'dp_save_row() text differs from the expected one';
    END IF;
    def := replace(def, keys_old, keys_new);
    def := replace(def, decl_old, decl_new);
    def := replace(def, chk_old, chk_add || chk_old);
    def := replace(def, ins_old, ins_new);
    def := replace(def, val_old, val_new);
    def := replace(def, upd_old, upd_new);
    EXECUTE def;
  END IF;
END $$;

-- dp_row_json: record_link after the company. The label is read inside the function, so it is given only to a person in scope of the register module and region; the id pair carries no data.
DO $$
DECLARE
  def text;
  old_t text := $q$'assignee_user_id', p_row.assignee_user_id, 'company_party_id', p_row.company_party_id,$q$;
  new_t text := $q$'assignee_user_id', p_row.assignee_user_id, 'company_party_id', p_row.company_party_id,
    'record_link', CASE WHEN p_row.linked_entity_id IS NULL THEN NULL ELSE jsonb_build_object('register_key', p_row.linked_register_key, 'entity_id', p_row.linked_entity_id,
      'label', CASE WHEN public.reg_user_in_scope(public.app_actor(), p_region, public.reg_module(p_row.linked_register_key))
                    THEN (SELECT public.reg_label(r.id) FROM public.register_records r WHERE r.entity_id = p_row.linked_entity_id AND r.is_current LIMIT 1) END,
      'href', '/registers/' || p_row.linked_register_key || '?record=' || p_row.linked_entity_id::text) END,$q$;
BEGIN
  def := pg_get_functiondef('public.dp_row_json(integer,date,uuid,public.daily_plan_rows)'::regprocedure);
  IF position('record_link' IN def) = 0 THEN
    IF position(old_t IN def) = 0 THEN RAISE EXCEPTION 'dp_row_json() text differs from the expected one'; END IF;
    EXECUTE replace(def, old_t, new_t);
  END IF;
END $$;

-- dp_audit_row: both fields, so a link change is audited with before and after.
DO $$
DECLARE
  def text;
  old_t text := $q$'assignee_user_id', p.assignee_user_id, 'company_party_id', p.company_party_id)$q$;
  new_t text := $q$'assignee_user_id', p.assignee_user_id, 'company_party_id', p.company_party_id,
                                 'linked_register_key', p.linked_register_key, 'linked_entity_id', p.linked_entity_id)$q$;
BEGIN
  def := pg_get_functiondef('public.dp_audit_row(public.daily_plan_rows)'::regprocedure);
  IF position('linked_entity_id' IN def) = 0 THEN
    IF position(old_t IN def) = 0 THEN RAISE EXCEPTION 'dp_audit_row() text differs from the expected one'; END IF;
    EXECUTE replace(def, old_t, new_t);
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['daily_plan_link_on()', 'ui_features_seed()', 'ui_features_validate(jsonb)', 'dp_save_row(integer,date,uuid,jsonb,integer)', 'dp_row_json(integer,date,uuid,public.daily_plan_rows)', 'dp_audit_row(public.daily_plan_rows)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
  END LOOP;
  REVOKE ALL ON FUNCTION daily_plan_link_on() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION daily_plan_link_on() TO pmis_definer;
END $$;
