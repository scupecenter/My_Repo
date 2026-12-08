-- 3404_field_events (GAP2-11, contract 0.15.3404): the server door for queued field events:
-- geofenced crew check-in, customer sign-off and field completion, built offline on the device
-- (web lib/fieldCheckin.ts) and sent on sync to POST /sites/{site_id}/field-events.
-- Mirror: db/sql/3404_field_events.sql (kept byte-identical).
--
-- Additive. What this adds, and nothing else:
--   1. field_events: one row per accepted event (site, region, optional snag, kind, the payload
--      as sent, who recorded it, the event's own time and the receive time). Rows are never
--      updated or deleted by the application; the data reset clears them with the sites part.
--   2. field_event_record(site, kind, payload, snag, event_at): the only write door, SECURITY
--      DEFINER like the rest of the engine. It repeats the actor and region check (sites view in
--      the site's region, otherwise not_found) and writes the audit row field_event_recorded
--      (kind and event id only: the payload holds a customer name and signature, so it is not
--      copied into the audit log). The gate checks (geofence recomputed from the registered
--      site point, sign-off fields, completion gates) run in the API before this door.
--   3. ui.features gains the section field_checkin (the seed of FIELD_CHECKIN_SEED on the web:
--      checkin_enabled, geofence_radius_m 300 [50..5000, as qc.geofence_radius_m],
--      max_gps_accuracy_m 100 [5..1000], max_gps_age_seconds 300 [30..3600],
--      max_event_age_days 7 [1..30],
--      require_inside_geofence, allow_outside_override_with_reason, signoff_required,
--      require_customer_company, require_customer_role, require_typed_signature,
--      require_consent, completion_requires_checkin, completion_requires_signoff; the switches
--      default on). ui_features_seed() and ui_features_validate(jsonb) are patched in place and
--      idempotently (the 1531 pattern); the setting is still written only through
--      admin_set_ui_features (existing guard, reason, If-Match, audit).
-- No permission key, role or existing policy changes. Reading field_events follows the region
-- read scope (the same RLS check as task_checklist_items, 0887); pmis_app has no direct grant.

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.field_events (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id     uuid NOT NULL REFERENCES public.sites (id) ON DELETE CASCADE,
  region_id   integer NOT NULL,
  snag_id     uuid REFERENCES public.snags (id) ON DELETE SET NULL,
  kind        text NOT NULL CHECK (kind IN ('crew_checkin', 'customer_signoff', 'field_completion')),
  payload     jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  recorded_by uuid REFERENCES public.users (id) ON DELETE SET NULL,
  event_at    timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  version     integer NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS field_events_site ON public.field_events (site_id, created_at DESC);
CREATE INDEX IF NOT EXISTS field_events_kind ON public.field_events (kind, created_at DESC);
COMMENT ON TABLE public.field_events IS '3404 (GAP2-11): queued field events accepted by POST /sites/{site_id}/field-events (crew check-in, customer sign-off, field completion). Written only by field_event_record; rows are never updated.';

ALTER TABLE public.field_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.field_events FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON public.field_events;
CREATE POLICY rls_select ON public.field_events FOR SELECT USING (app_region_read(false, region_id));

DROP TRIGGER IF EXISTS a_wf_backstop ON public.field_events;
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.field_events FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

REVOKE ALL ON public.field_events FROM PUBLIC;
GRANT SELECT, INSERT ON public.field_events TO pmis_definer;
GRANT SELECT ON public.sites, public.snags, public.users TO pmis_definer;

-- The only write door: the caller must see the site (sites view in its region); anything else is not_found.
CREATE OR REPLACE FUNCTION public.field_event_record(p_site uuid, p_kind text, p_payload jsonb, p_snag uuid, p_event_at timestamptz) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); st public.sites%ROWTYPE; regs int[]; nid uuid; ts timestamptz;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_kind NOT IN ('crew_checkin', 'customer_signoff', 'field_completion') OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path', '/kind', 'code', 'invalid', 'message', 'kind is crew_checkin, customer_signoff or field_completion.'))));
  END IF;
  SELECT * INTO st FROM public.sites WHERE id = p_site;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  regs := public.wf_actor_regions('sites', 'view');
  IF regs IS NOT NULL AND NOT (st.region_id = ANY (regs)) THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_snag IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.snags WHERE id = p_snag AND site_id = p_site) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path', '/payload/snag_id', 'code', 'snag_site_mismatch', 'message', 'The snag does not belong to this site.'))));
  END IF;
  INSERT INTO public.field_events (site_id, region_id, snag_id, kind, payload, recorded_by, event_at)
  VALUES (p_site, st.region_id, p_snag, p_kind, p_payload, a, p_event_at)
  RETURNING id, created_at INTO nid, ts;
  PERFORM public.log_audit_write('field_event_recorded', 'site', p_site::text, NULL,
    jsonb_build_object('event_id', nid, 'kind', p_kind, 'snag_id', p_snag, 'event_at', p_event_at),
    'Field event received from the field outbox (GAP2-11, migration 3404).');
  RETURN jsonb_build_object('id', nid, 'site_id', p_site, 'region_id', st.region_id, 'snag_id', p_snag,
    'kind', p_kind, 'payload', p_payload, 'recorded_by', a, 'event_at', p_event_at,
    'recorded_at', ts, 'version', 1);
END $$;

-- ui.features: the field_checkin section (seed and validation patched in place, 1531 pattern).
DO $$
DECLARE
  def text;
  seed_marker text := '"field_pwa": {';
  seed_add text := '"field_checkin": {"checkin_enabled": true, "geofence_radius_m": 300, "max_gps_accuracy_m": 100, "max_gps_age_seconds": 300, "max_event_age_days": 7, "require_inside_geofence": true, "allow_outside_override_with_reason": true, "signoff_required": true, "require_customer_company": true, "require_customer_role": true, "require_typed_signature": true, "require_consent": true, "completion_requires_checkin": true, "completion_requires_signoff": true}, ';
  list_marker text := '''field_pwa'', ';
  list_add text := '''field_pwa'', ''field_checkin'', ';
  block_marker text := '  s := p_sections -> ''field_pwa'';';
  block_add text := $blk$  s := p_sections -> 'field_checkin';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/field_checkin', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('checkin_enabled', 'geofence_radius_m', 'max_gps_accuracy_m', 'max_gps_age_seconds', 'max_event_age_days', 'require_inside_geofence', 'allow_outside_override_with_reason', 'signoff_required', 'require_customer_company', 'require_customer_role', 'require_typed_signature', 'require_consent', 'completion_requires_checkin', 'completion_requires_signoff') THEN
          errs := errs || public.reg_err_item('/sections/field_checkin/' || kk, 'unknown_key', 'Unknown key.');
        ELSIF kk = 'geofence_radius_m' THEN
          IF jsonb_typeof(s -> kk) <> 'number' OR (s ->> kk) !~ '^[0-9]{1,4}$' OR (s ->> kk)::integer NOT BETWEEN 50 AND 5000 THEN errs := errs || public.reg_err_item('/sections/field_checkin/' || kk, 'out_of_range', 'A whole number of metres, 50 to 5000.'); END IF;
        ELSIF kk = 'max_gps_accuracy_m' THEN
          IF jsonb_typeof(s -> kk) <> 'number' OR (s ->> kk) !~ '^[0-9]{1,4}$' OR (s ->> kk)::integer NOT BETWEEN 5 AND 1000 THEN errs := errs || public.reg_err_item('/sections/field_checkin/' || kk, 'out_of_range', 'A whole number of metres, 5 to 1000.'); END IF;
        ELSIF kk = 'max_gps_age_seconds' THEN
          IF jsonb_typeof(s -> kk) <> 'number' OR (s ->> kk) !~ '^[0-9]{1,4}$' OR (s ->> kk)::integer NOT BETWEEN 30 AND 3600 THEN errs := errs || public.reg_err_item('/sections/field_checkin/' || kk, 'out_of_range', 'A whole number of seconds, 30 to 3600.'); END IF;
        ELSIF kk = 'max_event_age_days' THEN
          IF jsonb_typeof(s -> kk) <> 'number' OR (s ->> kk) !~ '^[0-9]{1,2}$' OR (s ->> kk)::integer NOT BETWEEN 1 AND 30 THEN errs := errs || public.reg_err_item('/sections/field_checkin/' || kk, 'out_of_range', 'A whole number of days, 1 to 30.'); END IF;
        ELSIF jsonb_typeof(s -> kk) <> 'boolean' THEN errs := errs || public.reg_err_item('/sections/field_checkin/' || kk, 'invalid', 'true or false.'); END IF;
      END LOOP;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"field_checkin"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no field_pwa section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/field_checkin' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no field_pwa block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

-- Data reset coverage (0152 pattern, as 0887): the events belong to the sites part.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''field_events''' IN def) = 0 THEN
    IF position('(''task_level_voters'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the task_level_voters row was not found'; END IF;
    def := replace(def, '(''task_level_voters'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),',
      '(''task_level_voters'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''field_events'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''field_events''' IN def) = 0 THEN
    IF position('''team_scope_checks'', ''comment_mentions'', ' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: the cascaded anchor was not found'; END IF;
    def := replace(def, '''team_scope_checks'', ''comment_mentions'', ',
      '''team_scope_checks'', ''comment_mentions'', ''field_events'', ');
    EXECUTE def;
  END IF;
END $$;
GRANT SELECT, DELETE ON public.field_events TO pmis_reset_owner;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['field_event_record(uuid,text,jsonb,uuid,timestamptz)', 'ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.field_event_record(uuid, text, jsonb, uuid, timestamptz) TO pmis_app;
    REVOKE ALL ON public.field_events FROM pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('field_events_applied', 'workflow', NULL,
        jsonb_build_object('table', 'field_events', 'door', 'field_event_record',
          'kinds', jsonb_build_array('crew_checkin', 'customer_signoff', 'field_completion'),
          'ui_features', 'section field_checkin added to ui.features'),
        'GAP2-11 (migration 3404, contract 0.15.3404): queued field events are received, re-checked and stored; audit field_event_recorded.');
