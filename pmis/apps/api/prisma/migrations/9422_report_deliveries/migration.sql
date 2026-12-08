<<<<<<<< HEAD:pmis/apps/api/prisma/migrations/1839_report_deliveries/migration.sql
-- 1839: Report Center, send by email with a delivery log and a saved snapshot of each run (step 4a, contract 0.15.601).
-- Mirror: db/sql/1839_report_deliveries.sql (kept byte-identical).
========
-- 9422: Report Center, send by email with a delivery log and a saved snapshot of each run (step 4a, contract 0.15.601).
-- Mirror: apps/api/prisma/migrations/9422_report_deliveries/migration.sql (kept byte-identical).
>>>>>>>> f2a099c9d8627bacbdb01daad5127a6b81d4f453:pmis/apps/api/prisma/migrations/9422_report_deliveries/migration.sql
--
-- Sending a report to system users writes one delivery: the report key, the options, the as-of time, the figures as they were read (the snapshot, so a number can be
-- reproduced later) and one row per recipient with the outcome of its mail. The mail itself is plain text with a link and no data (the way scheduled exports mail),
-- so a recipient opens the report under their own grants and regions: sending never widens what anyone can see. Recipients are active system users only.
-- Additive. Door tables: written and read only by the functions below (owner pmis_definer, RLS on, the API role has no table right).
--   1. report_deliveries and report_delivery_recipients
--   2. report_delivery_send / _mark / _list / _snapshot
--   3. mail kind report_ready (patched into the catalogue in place)
-- Data reset: KEEP (the delivery log is a record of what was sent).

CREATE TABLE IF NOT EXISTS report_deliveries (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  report_key  text NOT NULL CHECK (char_length(report_key) BETWEEN 1 AND 60),
  params      jsonb NOT NULL DEFAULT '{}'::jsonb,
  as_of       timestamptz(6) NOT NULL,
  row_count   integer NOT NULL DEFAULT 0 CHECK (row_count >= 0),
  snapshot    jsonb NOT NULL,
  note        text CHECK (note IS NULL OR char_length(note) <= 500),
  created_by  uuid NOT NULL REFERENCES users (id) ON UPDATE CASCADE,
  created_at  timestamptz(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS report_deliveries_by_creator ON report_deliveries (created_by, created_at DESC);

CREATE TABLE IF NOT EXISTS report_delivery_recipients (
  delivery_id uuid NOT NULL REFERENCES report_deliveries (id) ON UPDATE CASCADE ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users (id) ON UPDATE CASCADE,
  status      text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'skipped', 'failed')),
  mail_id     text,
  error       text CHECK (error IS NULL OR char_length(error) <= 300),
  updated_at  timestamptz(6) NOT NULL DEFAULT now(),
  PRIMARY KEY (delivery_id, user_id)
);
COMMENT ON TABLE report_deliveries IS 'Report Center deliveries (contract 0.15.601): who sent which report, with what options, as of when, and the figures as read. Door table.';
COMMENT ON TABLE report_delivery_recipients IS 'Report Center delivery log (contract 0.15.601): one row per recipient with the outcome of its mail. Door table.';
ALTER TABLE report_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE report_delivery_recipients ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'report_deliveries' AND policyname = 'report_deliveries_door') THEN
    CREATE POLICY report_deliveries_door ON report_deliveries FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'report_delivery_recipients' AND policyname = 'report_delivery_recipients_door') THEN
    CREATE POLICY report_delivery_recipients_door ON report_delivery_recipients FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;

-- Records one delivery and its recipients. Recipients: 1 to 20 distinct active users. A recipient that is not active is refused, not skipped.
CREATE OR REPLACE FUNCTION report_delivery_send(p_key text, p_params jsonb, p_snapshot jsonb, p_as_of timestamptz, p_rows integer, p_recipients uuid[], p_note text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); r uuid[]; bad int; did uuid;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT coalesce(array_agg(DISTINCT x), '{}') INTO r FROM unnest(coalesce(p_recipients, '{}')) x;
  IF cardinality(r) < 1 OR cardinality(r) > 20 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/recipients', 'invalid', 'Pick 1 to 20 recipients.')));
  END IF;
  SELECT count(*) INTO bad FROM unnest(r) x WHERE NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = x AND u.status = 'active' AND u.deleted_at IS NULL);
  IF bad > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/recipients', 'invalid', 'Recipients must be active system users.')));
  END IF;
  IF p_note IS NOT NULL AND char_length(p_note) > 500 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/note', 'too_long', 'A note is up to 500 characters.')));
  END IF;
  INSERT INTO public.report_deliveries (report_key, params, as_of, row_count, snapshot, note, created_by)
  VALUES (p_key, coalesce(p_params, '{}'::jsonb), p_as_of, greatest(coalesce(p_rows, 0), 0), p_snapshot, nullif(btrim(p_note), ''), a) RETURNING id INTO did;
  INSERT INTO public.report_delivery_recipients (delivery_id, user_id) SELECT did, x FROM unnest(r) x;
  PERFORM public.log_audit_write('report_delivery_send', 'report_delivery', did::text, NULL, jsonb_build_object('report', p_key, 'recipients', cardinality(r), 'rows', p_rows), NULL);
  RETURN jsonb_build_object('id', did, 'recipients', to_jsonb(r));
END $$;

-- The outcome of one recipient's mail (the sender only; written right after the mail is queued).
CREATE OR REPLACE FUNCTION report_delivery_mark(p_delivery uuid, p_user uuid, p_status text, p_mail_id text, p_error text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_status NOT IN ('queued', 'skipped', 'failed') THEN RAISE EXCEPTION 'bad status'; END IF;
  UPDATE public.report_delivery_recipients rr SET status = p_status, mail_id = p_mail_id, error = left(p_error, 300), updated_at = now()
  WHERE rr.delivery_id = p_delivery AND rr.user_id = p_user AND EXISTS (SELECT 1 FROM public.report_deliveries d WHERE d.id = p_delivery AND d.created_by = a);
END $$;

-- The log: the caller's own deliveries, newest first; a System Admin with Settings view sees all. The snapshot is not in the list.
CREATE OR REPLACE FUNCTION report_delivery_list(p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); adm boolean;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  adm := public.app_actor_is_admin('settings', 'view') AND public.app_actor_region_filter('settings', 'view') IS NULL;
  RETURN coalesce((
    SELECT jsonb_agg(j ORDER BY (j ->> 'created_at') DESC) FROM (
      SELECT jsonb_build_object('id', d.id, 'report_key', d.report_key, 'params', d.params, 'as_of', d.as_of, 'row_count', d.row_count, 'note', d.note,
        'created_by', d.created_by, 'created_by_name', cu.display_name, 'created_at', d.created_at,
        'recipients', coalesce((SELECT jsonb_agg(jsonb_build_object('user_id', rr.user_id, 'name', ru.display_name, 'status', rr.status, 'error', rr.error) ORDER BY ru.display_name)
          FROM public.report_delivery_recipients rr JOIN public.users ru ON ru.id = rr.user_id WHERE rr.delivery_id = d.id), '[]'::jsonb)) AS j
      FROM public.report_deliveries d JOIN public.users cu ON cu.id = d.created_by
      WHERE adm OR d.created_by = a ORDER BY d.created_at DESC LIMIT least(greatest(coalesce(p_limit, 50), 1), 200)) q), '[]'::jsonb);
END $$;

-- The saved figures of one delivery: its sender, or a System Admin with Settings view.
CREATE OR REPLACE FUNCTION report_delivery_snapshot(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); d public.report_deliveries%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO d FROM public.report_deliveries x WHERE x.id = p_id;
  IF NOT FOUND OR NOT (d.created_by = a OR (public.app_actor_is_admin('settings', 'view') AND public.app_actor_region_filter('settings', 'view') IS NULL)) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  RETURN d.snapshot;
END $$;

-- the mail kind (patched in place so a later redefinition of the list is not undone)
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.mail_kind_catalogue()'::regprocedure);
  IF position('''report_ready''' IN def) = 0 THEN
    IF def !~ E'\\n\\s*\\]\\) WITH ORDINALITY' THEN RAISE EXCEPTION 'mail_kind_catalogue: the end of the kind list was not found'; END IF;
    def := regexp_replace(def, E'(\\n\\s*)\\]\\) WITH ORDINALITY', E',\\1  ''report_ready''\\1]) WITH ORDINALITY');
    EXECUTE def;
  END IF;
END $$;

-- data reset: KEEP, patched in place (0361 pattern)
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''report_deliveries''' IN def) = 0 THEN
    IF position('''phase_gate_rules''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    EXECUTE replace(def, '''phase_gate_rules''', '''phase_gate_rules'', ''report_deliveries'', ''report_delivery_recipients''');
  END IF;
END $$;

ALTER TABLE public.report_deliveries OWNER TO pmis_definer;
ALTER TABLE public.report_delivery_recipients OWNER TO pmis_definer;
REVOKE ALL ON public.report_deliveries, public.report_delivery_recipients FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON public.report_deliveries, public.report_delivery_recipients TO pmis_definer;
GRANT SELECT ON public.users TO pmis_definer;
GRANT SELECT, UPDATE ON public.report_deliveries, public.report_delivery_recipients TO pmis_reset_owner;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['report_delivery_send(text,jsonb,jsonb,timestamptz,integer,uuid[],text)', 'report_delivery_mark(uuid,uuid,text,text,text)', 'report_delivery_list(integer)', 'report_delivery_snapshot(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION report_delivery_send(text, jsonb, jsonb, timestamptz, integer, uuid[], text), report_delivery_mark(uuid, uuid, text, text, text),
      report_delivery_list(integer), report_delivery_snapshot(uuid) TO pmis_app;
  END IF;
END $$;
