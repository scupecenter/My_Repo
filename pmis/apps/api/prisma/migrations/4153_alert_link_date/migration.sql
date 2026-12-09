-- 4153_alert_link_date (triggers review gap C.8, links review gap 4 follow-up): an alert rule of kind date_approaching may name a field of the
-- linked record, `lk_<link field>__<target field>` (the one-hop read of #2067, same safety: fixed SQL, bound codes, the caller's own row security at read).
-- Settings-controlled: the setting alert_rules.link_fields {"enabled"} is OFF by default (no seed row = off) and changes only through
-- admin_set_alert_link_fields (settings edit, reason, step-up at the door, audit). Offered in the catalogue to a System Admin only.
-- Additive: two helpers, one setting writer, one state reader, and in-place patches of alert_rule_params_errs and alert_rules_run (0700 anchors). No table,
-- no column, no permission key. Mirror: db/sql/4153_alert_link_date.sql (kept identical to this file).

-- The read: a plain field is the record's own value; an lk_ field is the value of the current linked record (entity id match, one hop, no link of a link).
CREATE OR REPLACE FUNCTION public.alert_rule_date_value(p_data jsonb, p_register text, p_field text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE
    WHEN p_field ~ '^lk_[a-z][a-z0-9_]*__[a-z][a-z0-9_]*$' AND position('__' IN substr(p_field, 4, position('__' IN p_field) - 4)) = 0 THEN (
      SELECT lt.data ->> substr(p_field, position('__' IN p_field) + 2)
      FROM public.register_records lt
      WHERE lt.is_current
        AND lt.register_key = (SELECT l.target_register FROM public.register_links l WHERE l.register_key = p_register AND l.field_code = substr(p_field, 4, position('__' IN p_field) - 4) AND l.is_active)
        AND lt.entity_id::text = p_data ->> substr(p_field, 4, position('__' IN p_field) - 4)
      LIMIT 1)
    ELSE p_data ->> p_field
  END
$$;
COMMENT ON FUNCTION public.alert_rule_date_value(jsonb, text, text) IS '4153: the date value of an alert rule field; lk_<link>__<target> reads the current linked record (one hop).';

CREATE OR REPLACE FUNCTION public.alert_link_fields_on() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT (s.value ->> 'enabled')::boolean FROM public.settings s WHERE s.key = 'alert_rules.link_fields'), false)
$$;
COMMENT ON FUNCTION public.alert_link_fields_on() IS '4153: the alert_rules.link_fields setting, off when the row is missing.';

-- A lk_ reference is valid when it is well formed (the #2067 name rules) and the link and the target date field are live.
CREATE OR REPLACE FUNCTION public.alert_link_date_ref_valid(p_register text, p_ref text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  WITH parts AS (
    SELECT substr(p_ref, 4, position('__' IN p_ref) - 4) AS link, substr(p_ref, position('__' IN p_ref) + 2) AS target
  )
  SELECT CASE WHEN p_ref ~ '^lk_[a-z][a-z0-9_]*__[a-z][a-z0-9_]*$' AND length(p_ref) <= 61
                   AND (SELECT link FROM parts) !~ '_$' AND (SELECT target FROM parts) !~ '_$'
                   AND position('__' IN (SELECT link FROM parts)) = 0 AND position('__' IN (SELECT target FROM parts)) = 0
              THEN EXISTS (
                SELECT 1 FROM public.register_links l
                JOIN public.register_fields tf ON tf.register_key = l.target_register AND tf.code = (SELECT target FROM parts) AND tf.field_type = 'date' AND tf.is_active
                WHERE l.register_key = p_register AND l.field_code = (SELECT link FROM parts) AND l.is_active)
              ELSE false END
$$;
COMMENT ON FUNCTION public.alert_link_date_ref_valid(text, text) IS '4153: a lk_<link>__<target> date reference is valid when the link and the target date field are live.';

CREATE OR REPLACE FUNCTION public.alert_link_fields_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  RETURN (SELECT jsonb_build_object('enabled', public.alert_link_fields_on()));
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_alert_link_fields(p_enabled boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('alert_rules.link_fields', '{"enabled": false}'::jsonb, '4153 (triggers gap C.8): alert rules may name a linked record date field (lk_<link>__<target>). Changed only through admin_set_alert_link_fields.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'alert_rules.link_fields' FOR UPDATE;
  cur := (SELECT value FROM public.settings WHERE key = 'alert_rules.link_fields');
  IF coalesce((cur ->> 'enabled')::boolean, false) IS NOT DISTINCT FROM p_enabled THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'That is already the linked date fields setting.'));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('enabled', p_enabled), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'alert_rules.link_fields';
  PERFORM public.log_audit_write('alert_link_fields_update', 'setting', 'alert_rules.link_fields', cur, jsonb_build_object('enabled', p_enabled), btrim(p_reason));
  RETURN public.alert_link_fields_state();
END $$;

-- The save check: the date_field of date_approaching is a plain date field, or a valid lk_ reference while the setting is on.
DO $$
DECLARE def text; ins text; n int;
BEGIN
  def := pg_get_functiondef('public.alert_rule_params_errs(text,jsonb)'::regprocedure);
  IF position('alert_link_date_ref_valid' IN def) > 0 THEN RETURN; END IF;
  ins := $a$SELECT 1 FROM public.register_fields f WHERE f.register_key = p_params ->> 'register_key' AND f.code = p_params ->> 'date_field' AND f.field_type = 'date') THEN$a$;
  n := (length(def) - length(replace(def, ins, ''))) / length(ins);
  IF n <> 1 THEN RAISE EXCEPTION 'alert_rule_params_errs: expected one date_field check, found %', n; END IF;
  def := replace(def, ins,
    $b$SELECT 1 FROM public.register_fields f WHERE f.register_key = p_params ->> 'register_key' AND f.code = p_params ->> 'date_field' AND f.field_type = 'date')
      AND NOT (public.alert_link_fields_on() AND public.alert_link_date_ref_valid(p_params ->> 'register_key', p_params ->> 'date_field')) THEN$b$);
  EXECUTE def;
END $$;

-- The daily evaluation: every read of the rule's date field goes through alert_rule_date_value (plain fields are untouched).
DO $$
DECLARE def text; a text; b text; na int; nb int;
BEGIN
  def := pg_get_functiondef('public.alert_rules_run(date)'::regprocedure);
  IF position('alert_rule_date_value' IN def) > 0 THEN RETURN; END IF;
  a := $a$rec.data ->> (r.params ->> 'date_field')$a$;
  b := $b$c.data ->> (r.params ->> 'date_field')$b$;
  na := (length(def) - length(replace(def, a, ''))) / length(a);
  nb := (length(def) - length(replace(def, b, ''))) / length(b);
  IF na <> 3 OR nb <> 5 THEN RAISE EXCEPTION 'alert_rules_run: expected 3 rec and 5 c reads of date_field, found % and %', na, nb; END IF;
  def := replace(def, a, $c$public.alert_rule_date_value(rec.data, r.params ->> 'register_key', r.params ->> 'date_field')$c$);
  def := replace(def, b, $d$public.alert_rule_date_value(c.data, r.params ->> 'register_key', r.params ->> 'date_field')$d$);
  EXECUTE def;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['alert_rule_date_value(jsonb,text,text)', 'alert_link_fields_on()', 'alert_link_date_ref_valid(text,text)', 'alert_link_fields_state()', 'admin_set_alert_link_fields(boolean,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION alert_link_fields_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION admin_set_alert_link_fields(boolean, text) TO pmis_app;
  END IF;
END $$;
