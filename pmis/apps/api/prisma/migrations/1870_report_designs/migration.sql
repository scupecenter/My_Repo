<<<<<<<< HEAD:pmis/apps/api/prisma/migrations/1870_report_designs/migration.sql
-- 1870: Report Center, saved report designs (R3, contract 0.15.609). Additive: one door table and three functions.
-- Mirror: db/sql/1870_report_designs.sql (kept byte-identical).
========
-- 9426: Report Center, saved report designs (R3, contract 0.15.609). Additive: one door table and three functions.
-- Mirror: db/sql/9426_report_designs.sql (kept byte-identical).
>>>>>>>> f2a099c9d8627bacbdb01daad5127a6b81d4f453:pmis/apps/api/prisma/migrations/9426_report_designs/migration.sql
--
-- A design is a named set of options for one ready report: the display (table, cards, groups, chart), the period, the grouping, the calculated columns and the colour
-- rules (0.15.608), all inside `options` (validated by the API against the same schema as a report run). A design holds no figures and no rows. Opening one only
-- fills the options in; the run still reads the register under the reader's own grants, regions and row rules, so a design never widens what anyone sees.
-- Private to its owner by default; `shared` makes it visible to every signed-in user (read only: only the owner changes or hides it). At most 30 per owner.
-- Removing hides it (removed_at), the row stays. Door table: RLS on, read and written only by the functions below. Data reset: KEEP.

CREATE TABLE IF NOT EXISTS report_designs (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id   uuid NOT NULL REFERENCES users (id) ON UPDATE CASCADE,
  report_key text NOT NULL CHECK (char_length(report_key) BETWEEN 1 AND 60),
  name       text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
  options    jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(options) = 'object' AND pg_column_size(options) <= 8000),
  shared     boolean NOT NULL DEFAULT false,
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now(),
  removed_at timestamptz(6)
);
CREATE INDEX IF NOT EXISTS report_designs_by_report ON report_designs (report_key) WHERE removed_at IS NULL;
CREATE INDEX IF NOT EXISTS report_designs_by_owner ON report_designs (owner_id) WHERE removed_at IS NULL;
COMMENT ON TABLE report_designs IS 'Report Center saved designs (contract 0.15.609): options of one report, private or shared read-only. No figures. Door table; hidden, never deleted.';
ALTER TABLE report_designs ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'report_designs' AND policyname = 'report_designs_door') THEN
    CREATE POLICY report_designs_door ON report_designs FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION report_design_json(d public.report_designs, a uuid) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('id', d.id, 'report_key', d.report_key, 'name', d.name, 'options', d.options, 'shared', d.shared, 'mine', d.owner_id = a,
    'owner_name', (SELECT u.display_name FROM public.users u WHERE u.id = d.owner_id), 'updated_at', d.updated_at)
$$;

-- The caller's own designs and the shared ones of other people, for one report (or all when the key is NULL).
CREATE OR REPLACE FUNCTION report_design_list(p_key text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('items', coalesce((SELECT jsonb_agg(public.report_design_json(d, a) ORDER BY (d.owner_id = a) DESC, d.name, d.created_at)
    FROM public.report_designs d WHERE d.removed_at IS NULL AND (p_key IS NULL OR d.report_key = p_key) AND (d.owner_id = a OR d.shared)), '[]'::jsonb));
END $$;

-- Create (no id) or change (id) one of the caller's own designs. At most 30 live designs per owner.
CREATE OR REPLACE FUNCTION report_design_save(p_item jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); rec public.report_designs%ROWTYPE; nm text := btrim(coalesce(p_item ->> 'name', '')); opt jsonb := coalesce(p_item -> 'options', '{}'::jsonb);
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF char_length(nm) NOT BETWEEN 1 AND 80 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/name', 'invalid', 'A name of 1 to 80 characters.')));
  END IF;
  IF jsonb_typeof(opt) <> 'object' OR pg_column_size(opt) > 8000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/options', 'invalid', 'The options are too large or not an object.')));
  END IF;
  IF p_item ? 'id' THEN
    UPDATE public.report_designs d SET name = nm, options = opt, shared = coalesce((p_item ->> 'shared')::boolean, false), updated_at = now()
    WHERE d.id = (p_item ->> 'id')::uuid AND d.owner_id = a AND d.removed_at IS NULL RETURNING * INTO rec;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  ELSE
    IF (SELECT count(*) FROM public.report_designs d WHERE d.owner_id = a AND d.removed_at IS NULL) >= 30 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/name', 'too_many', 'At most 30 saved designs per person.')));
    END IF;
    INSERT INTO public.report_designs (owner_id, report_key, name, options, shared)
    VALUES (a, p_item ->> 'report_key', nm, opt, coalesce((p_item ->> 'shared')::boolean, false)) RETURNING * INTO rec;
  END IF;
  PERFORM public.log_audit_write('report_design_save', 'report_design', rec.id::text, NULL, jsonb_build_object('report', rec.report_key, 'shared', rec.shared), NULL);
  RETURN public.report_design_json(rec, a);
END $$;

CREATE OR REPLACE FUNCTION report_design_remove(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor();
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.report_designs d SET removed_at = now(), shared = false WHERE d.id = p_id AND d.owner_id = a AND d.removed_at IS NULL;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.log_audit_write('report_design_remove', 'report_design', p_id::text, NULL, NULL, NULL);
END $$;

-- data reset: KEEP, patched in place (0361 pattern)
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''report_designs''' IN def) = 0 THEN
    IF position('''report_schedules''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the report_schedules anchor was not found (1847 first)'; END IF;
    EXECUTE replace(def, '''report_schedules''', '''report_schedules'', ''report_designs''');
  END IF;
END $$;

ALTER TABLE public.report_designs OWNER TO pmis_definer;
REVOKE ALL ON public.report_designs FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON public.report_designs TO pmis_definer;
GRANT SELECT, UPDATE ON public.report_designs TO pmis_reset_owner;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['report_design_list(text)', 'report_design_save(jsonb)', 'report_design_remove(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION report_design_list(text), report_design_save(jsonb), report_design_remove(uuid) TO pmis_app;
  END IF;
END $$;
