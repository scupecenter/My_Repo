-- 4274_derive_materialized (G11): the derived values of the cross-register derive rules (0363) are stored at write time, so search, export and alert rules can read them.
-- Mirror: db/sql/4274_derive_materialized.sql (kept byte-identical).
--
-- WHAT. Migration 0363 computes the derive.rules values only when a register list or record is read (derive_values) and never stores them, so the global search
-- (search_register_text over data), the register export (data[c.code]) and the alert rules (data ->> ...) cannot see them. This migration stores them in
-- register_records.data under the rule output key, at write time, with the same resolution as derive_values (the configured value of the matching approved
-- current source record, latest first; nothing when no source matches). The read path is untouched: the register read still overlays the live derive_values(),
-- so a record the refresh has not reached yet still shows the right value and the derive_disclosed audit still fires on reads.
--   1. derive_rule_value(rule, data, site): the resolution of one rule for one record, copied verbatim from derive_values (0363) and parameterised, plus the
--      guard that a rule whose output collides with a real field of the target register resolves to nothing (a stored value must never overwrite a typed field).
--   2. derive_materialize_row(register, site, data): the row's data with every enabled rule of its register applied (value set, or the key removed when no
--      source matches, so a stale value never survives a change of link or site).
--   3. reg_computed_apply() is patched in place (the 0954/1369 pattern: pg_get_functiondef, anchored, idempotent, same owner and rights, no new trigger):
--      every insert and every change of the data of a record materializes its derived values. The trigger budget (docs/ops/trigger-budget.json) is unchanged:
--      no trigger is added or removed, and the added work on a save is one settings read plus, for a target register only, one indexed source lookup per rule.
--   4. derive_refresh_for_source(...) with a fold into reg_link_fills_apply() (the 1369 pattern, same event and condition): when a record becomes approved it
--      is a new source, so the stored values of the records it feeds are refreshed — the ones linked to it, and the ones of its site for the link-less and
--      site-fallback rules. Only rows whose stored values actually change are touched (the UPDATE sets data only, as the link fills do: no version or
--      updated_at bump). One summary audit row (derive_refreshed) per approval that refreshes at least one record.
--   5. derive_refresh_register(register): refreshes every current record of one register (used by the rule save and the backfill).
--   6. admin_save_derive_rules() is patched in place (anchored, idempotent): a rule output that collides with a real field of its target register is
--      rejected (field_collision), and after the rules are saved every register the old or the new rules target is refreshed, so a disabled rule clears its
--      stored values and a changed rule fills them.
--   7. Backfill: every current record of every register the current rules target is refreshed once, under app.region_ids '*' (the 1531 pattern) so the
--      refresh sees every region.
-- No table, column, grant, role or permission-key change. No API or web change: the read DTO already carries dto.derived (live) and dto.data now also
-- carries the stored values, so the export sheets and the alert labels read them from data.
-- Boundaries. A source that leaves 'approved' without a new version being approved (voiding an approved record is refused by reg_void_record) has no event
-- to refresh from; derive_refresh_register() is the manual repair for direct database writes. The refresh of a source approval runs in the approver's
-- region scope, exactly like derive_values() on read.

SELECT set_config('app.region_ids', '*', true);

-- 1. The resolution of one rule for one record (0363, parameterised). The two branches are derive_values() verbatim: the configured value of the matching
-- approved current source record, latest approved first, or NULL when no source matches.
CREATE OR REPLACE FUNCTION derive_rule_value(p_rule jsonb, p_data jsonb, p_site uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE src record; val jsonb;
BEGIN
  IF coalesce(p_rule ->> 'output', '') !~ '^[a-z][a-z0-9_]{0,40}$' THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = p_rule ->> 'target_register' AND f.code = p_rule ->> 'output' AND f.is_active) THEN RETURN NULL; END IF;
  IF p_rule ->> 'source' = 'external_party' THEN
    SELECT s.id, p.id AS pid, p.name, p.type::text AS ptype INTO src
      FROM public.register_records s JOIN public.external_parties p ON p.id = s.external_party_id
      WHERE s.register_key = p_rule ->> 'source_register' AND s.is_current AND s.state = 'approved' AND s.voided_at IS NULL
        AND ((coalesce(p_rule ->> 'link_field', '') <> '' AND (p_data ->> (p_rule ->> 'link_field')) ~ '^[0-9a-f-]{36}$' AND (s.id::text = p_data ->> (p_rule ->> 'link_field') OR s.entity_id::text = p_data ->> (p_rule ->> 'link_field')))
             OR ((coalesce(p_rule ->> 'link_field', '') = '' OR coalesce((p_rule ->> 'site_fallback')::boolean, false)) AND p_site IS NOT NULL AND s.site_id = p_site))
      ORDER BY (coalesce(p_rule ->> 'link_field', '') <> '' AND (s.id::text = p_data ->> (p_rule ->> 'link_field') OR s.entity_id::text = p_data ->> (p_rule ->> 'link_field'))) DESC, s.approved_at DESC NULLS LAST, s.id LIMIT 1;
    IF src.id IS NOT NULL THEN val := jsonb_build_object('id', src.pid::text, 'name', src.name, 'type', src.ptype); END IF;
  ELSE
    SELECT s.id, s.data -> (p_rule ->> 'source') AS v INTO src
      FROM public.register_records s
      WHERE s.register_key = p_rule ->> 'source_register' AND s.is_current AND s.state = 'approved' AND s.voided_at IS NULL
        AND coalesce(s.data ->> (p_rule ->> 'source'), '') <> ''
        AND ((coalesce(p_rule ->> 'link_field', '') <> '' AND (p_data ->> (p_rule ->> 'link_field')) ~ '^[0-9a-f-]{36}$' AND (s.id::text = p_data ->> (p_rule ->> 'link_field') OR s.entity_id::text = p_data ->> (p_rule ->> 'link_field')))
             OR ((coalesce(p_rule ->> 'link_field', '') = '' OR coalesce((p_rule ->> 'site_fallback')::boolean, false)) AND p_site IS NOT NULL AND s.site_id = p_site))
      ORDER BY (coalesce(p_rule ->> 'link_field', '') <> '' AND (s.id::text = p_data ->> (p_rule ->> 'link_field') OR s.entity_id::text = p_data ->> (p_rule ->> 'link_field'))) DESC, s.approved_at DESC NULLS LAST, s.id LIMIT 1;
    IF src.id IS NOT NULL THEN val := src.v; END IF;
  END IF;
  RETURN val;
END $$;

-- 2. The row's data with every enabled rule of its register applied: the value is set, or the key is removed when no source matches.
CREATE OR REPLACE FUNCTION derive_materialize_row(p_register text, p_site uuid, p_data jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; rule jsonb; val jsonb; out jsonb := coalesce(p_data, '{}'::jsonb);
BEGIN
  SELECT value INTO cfg FROM public.settings WHERE key = 'derive.rules';
  IF cfg IS NULL OR jsonb_typeof(cfg -> 'rules') <> 'array' THEN RETURN out; END IF;
  FOR rule IN SELECT * FROM jsonb_array_elements(cfg -> 'rules') LOOP
    IF coalesce((rule ->> 'enabled')::boolean, true) IS NOT TRUE OR rule ->> 'target_register' <> p_register THEN CONTINUE; END IF;
    IF coalesce(rule ->> 'output', '') !~ '^[a-z][a-z0-9_]{0,40}$' THEN CONTINUE; END IF;
    val := public.derive_rule_value(rule, p_data, p_site);
    IF val IS NULL THEN out := out - (rule ->> 'output');
    ELSE out := jsonb_set(out, ARRAY[rule ->> 'output'], val); END IF;
  END LOOP;
  RETURN out;
END $$;

-- 5. Refresh every current record of one register (the rule save and the backfill). Only rows whose stored values actually change are touched.
CREATE OR REPLACE FUNCTION derive_refresh_register(p_register text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer := 0;
BEGIN
  WITH fresh AS (
    SELECT t.id, public.derive_materialize_row(t.register_key, t.site_id, t.data) AS d
    FROM public.register_records t
    WHERE t.register_key = p_register AND t.is_current AND t.voided_at IS NULL
  )
  UPDATE public.register_records t SET data = f.d FROM fresh f
  WHERE t.id = f.id AND t.data IS DISTINCT FROM f.d;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- 4. Refresh the stored values of the records one source record feeds: the ones linked to it (by id or entity id), and the ones of its site for the
-- link-less and site-fallback rules. Returns how many records changed.
CREATE OR REPLACE FUNCTION derive_refresh_for_source(p_id uuid, p_entity_id uuid, p_register text, p_site uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; rule jsonb; n integer := 0; c integer := 0;
BEGIN
  SELECT value INTO cfg FROM public.settings WHERE key = 'derive.rules';
  IF cfg IS NULL OR jsonb_typeof(cfg -> 'rules') <> 'array' THEN RETURN 0; END IF;
  FOR rule IN SELECT * FROM jsonb_array_elements(cfg -> 'rules') LOOP
    IF coalesce((rule ->> 'enabled')::boolean, true) IS NOT TRUE OR rule ->> 'source_register' <> p_register THEN CONTINUE; END IF;
    WITH fresh AS (
      SELECT t.id, public.derive_materialize_row(t.register_key, t.site_id, t.data) AS d
      FROM public.register_records t
      WHERE t.register_key = rule ->> 'target_register' AND t.is_current AND t.voided_at IS NULL
        AND ((coalesce(rule ->> 'link_field', '') <> '' AND (t.data ->> (rule ->> 'link_field')) IN (p_id::text, p_entity_id::text))
             OR ((coalesce(rule ->> 'link_field', '') = '' OR coalesce((rule ->> 'site_fallback')::boolean, false)) AND p_site IS NOT NULL AND t.site_id = p_site))
    )
    UPDATE public.register_records t SET data = f.d FROM fresh f
    WHERE t.id = f.id AND t.data IS DISTINCT FROM f.d;
    GET DIAGNOSTICS c = ROW_COUNT;
    n := n + c;
  END LOOP;
  IF n > 0 AND public.app_actor() IS NOT NULL THEN
    PERFORM public.log_audit_write('derive_refreshed', 'register_record', p_id::text, NULL,
      jsonb_build_object('source_register', p_register, 'targets_refreshed', n),
      'stored derived values refreshed from the approved source record', p_site);
  END IF;
  RETURN n;
END $$;

GRANT SELECT ON settings, register_records, external_parties, register_fields, audit_log TO pmis_definer;
GRANT UPDATE ON register_records TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['derive_rule_value(jsonb,jsonb,uuid)', 'derive_materialize_row(text,uuid,jsonb)', 'derive_refresh_register(text)', 'derive_refresh_for_source(uuid,uuid,text,uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f); END IF;
  END LOOP;
END $$;

-- 3. reg_computed_apply() materializes the derived values on every insert and every change of the data of a record (patched in place, 0954/1369 pattern).
DO $$
DECLARE def text; ins text;
BEGIN
  def := pg_get_functiondef('public.reg_computed_apply()'::regprocedure);
  IF position('derive_materialize_row' IN def) = 0 THEN
    IF position('  RETURN NEW;' IN def) = 0 THEN RAISE EXCEPTION 'reg_computed_apply() has no RETURN NEW to patch'; END IF;
    ins := $ins$  -- 4274 (G11): the cross-register derive rules (0363) are stored at write time, so search, export and alert rules can read them; the same resolution as derive_values(), never a real field.
  NEW.data := public.derive_materialize_row(NEW.register_key, NEW.site_id, NEW.data);
$ins$;
    def := replace(def, '  RETURN NEW;', ins || '  RETURN NEW;');
    EXECUTE def;
  END IF;
END $$;

-- 4. A record that becomes approved is a new source for the derive rules: refresh the stored derived values of the records it feeds (folded into
-- reg_link_fills_apply(), the 1369 pattern: same trigger, same event and condition, no new trigger).
DO $$
DECLARE def text; ins text;
BEGIN
  def := pg_get_functiondef('public.reg_link_fills_apply()'::regprocedure);
  IF position('derive_refresh_for_source' IN def) = 0 THEN
    IF position('IF NOT NEW.is_current OR NEW.state <> ''approved'' OR OLD.state = ''approved'' THEN RETURN NEW; END IF;' IN def) = 0 THEN RAISE EXCEPTION 'reg_link_fills_apply() has no approval guard to patch'; END IF;
    ins := $ins$  -- 4274 (G11): a record that becomes approved is a new source for the derive rules: refresh the stored derived values of the records it feeds.
  IF NEW.is_current AND NEW.state = 'approved' AND OLD.state IS DISTINCT FROM 'approved' THEN
    PERFORM public.derive_refresh_for_source(NEW.id, NEW.entity_id, NEW.register_key, NEW.site_id);
  END IF;
$ins$;
    def := replace(def, '  IF NOT NEW.is_current OR NEW.state <> ''approved'' OR OLD.state = ''approved'' THEN RETURN NEW; END IF;', ins || '  IF NOT NEW.is_current OR NEW.state <> ''approved'' OR OLD.state = ''approved'' THEN RETURN NEW; END IF;');
    EXECUTE def;
  END IF;
END $$;

-- 6. admin_save_derive_rules(): a rule output that collides with a real field of its target register is rejected, and after the rules are saved every
-- register the old or the new rules target is refreshed (patched in place, anchored, idempotent).
DO $$
DECLARE def text; ins text;
BEGIN
  def := pg_get_functiondef('public.admin_save_derive_rules(jsonb,text,integer)'::regprocedure);
  IF position('field_collision' IN def) = 0 THEN
    IF position('      ELSE outs :=' IN def) = 0 THEN RAISE EXCEPTION 'admin_save_derive_rules() has no output-else to patch'; END IF;
    ins := $ins$      ELSIF EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = r ->> 'target_register' AND f.code = r ->> 'output' AND f.is_active) THEN errs := errs || public.reg_err_item('/rules/' || i || '/output', 'field_collision', 'This register already has a field with this name.');
$ins$;
    def := replace(def, '      ELSE outs :=', ins || '      ELSE outs :=');
  END IF;
  IF position('derive_refresh_register' IN def) = 0 THEN
    IF position('  after := public.derive_rules_json();' IN def) = 0 THEN RAISE EXCEPTION 'admin_save_derive_rules() has no after-assignment to patch'; END IF;
    ins := $ins$  -- 4274 (G11): the stored values follow the rules: refresh every register the old or the new rules target, so a disabled rule clears its stored values and a changed rule fills them.
  FOR tg IN SELECT DISTINCT x ->> 'target_register' AS k FROM (
      SELECT jsonb_array_elements(coalesce(cur -> 'rules', '[]'::jsonb)) AS x
      UNION ALL
      SELECT jsonb_array_elements(coalesce(p_config -> 'rules', '[]'::jsonb)) AS x) s
    WHERE x ->> 'target_register' IS NOT NULL LOOP
    PERFORM public.derive_refresh_register(tg.k);
  END LOOP;
$ins$;
    def := replace(def, '  after := public.derive_rules_json();', ins || '  after := public.derive_rules_json();');
  END IF;
  EXECUTE def;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['reg_computed_apply()', 'admin_save_derive_rules(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', 'admin_save_derive_rules(jsonb,text,integer)');
  END IF;
END $$;

-- 7. Backfill: refresh every current record of every register the current rules target (rows already fresh are untouched).
DO $$
BEGIN
  FOR tg IN SELECT DISTINCT r ->> 'target_register' AS k FROM jsonb_array_elements(coalesce((SELECT value -> 'rules' FROM public.settings WHERE key = 'derive.rules'), '[]'::jsonb)) r LOOP
    PERFORM public.derive_refresh_register(tg.k);
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('derive_materialized_applied', 'workflow', NULL,
        jsonb_build_object('migration', 4274, 'materialized', 'derive.rules values stored in register_records.data at write time'),
        'G11 (migration 4274): derived values are stored at write time so search, export and alert rules can read them.');
