-- 10551_my_day_box_order (C5-12): drag-and-drop reorder of the My Day boxes, saved per user.
-- One row per user: box_order is the user's box order (a list of the eleven box keys of M5-7 plus
-- the seventh meetings box of C5-13); an empty list means the default order. The page applies the
-- order on every load: ordered visible boxes first, the rest appended in default order. No change to
-- any box logic or source. The keys are validated closed here and in the service (unknown keys and
-- duplicates are refused); box_order is a per-user pref, so it lives here — not in ui.features,
-- which holds the admin setting pins_limit (10550) only. Writes go through the SECURITY DEFINER
-- function only (pmis_app holds no direct grant on the table, the C5-10 pattern); the caller can
-- only ever touch their own row: the service passes the session user id, never a body value. The
-- box order is the caller's own pref, so no audit_log rows are written (the dashboard/profile pins
-- are unaudited the same way).
-- Mirror: db/sql/10551_my_day_box_order.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.my_day_prefs (
  user_id uuid PRIMARY KEY REFERENCES public.users (id) ON UPDATE CASCADE ON DELETE CASCADE,
  box_order jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(box_order) = 'array'),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- The eleven box keys of the My Day page (M5-7, ten boxes) plus the seventh meetings box (C5-13).
-- Kept as a literal list in both functions below: a key the page does not know is dropped on read,
-- never rendered, never stored back.
-- The caller's box order ([] = the default order): unknown keys are dropped on read, duplicates
-- collapse to their first place.
CREATE OR REPLACE FUNCTION public.my_day_prefs_json(p_user uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('box_order', coalesce((
    SELECT jsonb_agg(x ORDER BY o) FROM (
      SELECT DISTINCT ON (x) x, o
      FROM jsonb_array_elements_text(coalesce(
             (SELECT p.box_order FROM public.my_day_prefs p WHERE p.user_id = p_user), '[]'::jsonb))
           WITH ORDINALITY AS t(x, o)
      WHERE x IN ('late', 'due_today', 'awaiting', 'followed', 'daily_plan', 'inbox', 'meetings',
                  'gate_decisions', 'pmo_approvals', 'benefit_reviews', 'risk_escalations')
      ORDER BY x, o
    ) q), '[]'::jsonb))
$$;

-- Save the caller's box order. The service validates first (zod); the checks here are the second
-- line of defence: a bad list comes back ok:false with its code instead of being stored.
CREATE OR REPLACE FUNCTION public.my_day_prefs_set(p_user uuid, p_box_order jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  n integer;
  n_distinct integer;
BEGIN
  IF jsonb_typeof(p_box_order) <> 'array' THEN
    RETURN jsonb_build_object('ok', false, 'code', 'invalid');
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_box_order) AS t(x)
             WHERE x NOT IN ('late', 'due_today', 'awaiting', 'followed', 'daily_plan', 'inbox', 'meetings',
                             'gate_decisions', 'pmo_approvals', 'benefit_reviews', 'risk_escalations')) THEN
    RETURN jsonb_build_object('ok', false, 'code', 'unknown_box');
  END IF;
  SELECT count(*), count(DISTINCT x) INTO n, n_distinct FROM jsonb_array_elements_text(p_box_order) AS t(x);
  IF n <> n_distinct THEN
    RETURN jsonb_build_object('ok', false, 'code', 'duplicate_box');
  END IF;
  IF n > 11 THEN
    RETURN jsonb_build_object('ok', false, 'code', 'too_many');
  END IF;
  INSERT INTO public.my_day_prefs (user_id, box_order) VALUES (p_user, p_box_order)
  ON CONFLICT (user_id) DO UPDATE SET box_order = EXCLUDED.box_order, updated_at = now();
  RETURN jsonb_build_object('ok', true, 'box_order', p_box_order);
END $$;

ALTER TABLE public.my_day_prefs OWNER TO pmis_definer;
REVOKE ALL ON public.my_day_prefs FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.my_day_prefs TO pmis_definer;
REVOKE ALL ON public.my_day_prefs FROM pmis_app;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['my_day_prefs_json(uuid)', 'my_day_prefs_set(uuid, jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  GRANT EXECUTE ON FUNCTION public.my_day_prefs_json(uuid) TO pmis_app;
  GRANT EXECUTE ON FUNCTION public.my_day_prefs_set(uuid, jsonb) TO pmis_app;
END $$;

-- audit line for the migration itself (the same table the audited writes use)
INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('my_day_box_order_applied', 'workflow', NULL,
        jsonb_build_object('table', 'my_day_prefs + my_day_prefs_json/my_day_prefs_set added'),
        'Drag-and-drop reorder of the My Day boxes, saved per user (migration 10551, C5-12, contract 0.15.10551).');
