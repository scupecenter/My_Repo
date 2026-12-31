-- 202612311851_dom19_my_day_pmo (DOM-19, depends DOM-03): My Day benefit
-- and risk counters read one door, my_day_pmo_json(), scoped to the
-- signed-in actor: benefit reviews due where I am a reviewer and not yet
-- recorded, risk responses overdue where I am the owner (owner_id uuid
-- added beside the text owner_name and backfilled on an exact unique
-- display-name match), and control-tower exceptions I own. The service
-- no longer swallows query failures into a trustworthy-looking zero.
-- Activation is automatic. Mirror: db/sql byte-identical.
SELECT set_config('app.region_ids', '*', true);

ALTER TABLE public.pmo_risk_responses
  ADD COLUMN IF NOT EXISTS owner_id uuid REFERENCES public.users (id) ON DELETE SET NULL;
UPDATE public.pmo_risk_responses r SET owner_id = u.id
FROM public.users u
WHERE r.owner_id IS NULL AND r.owner_name IS NOT NULL
  AND u.display_name = r.owner_name
  AND (SELECT count(*) FROM public.users u2 WHERE u2.display_name = r.owner_name) = 1;
CREATE INDEX IF NOT EXISTS pmo_risk_responses_owner_due
  ON public.pmo_risk_responses (owner_id, due_date)
  WHERE status IN ('planned', 'in_progress');

CREATE OR REPLACE FUNCTION public.my_day_pmo_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); benefits jsonb; risks jsonb; exceptions jsonb;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT coalesce(jsonb_agg(x ORDER BY x ->> 'review_date', x ->> 'benefit_id'), '[]'::jsonb)
    INTO benefits
  FROM (
    SELECT jsonb_build_object(
      'benefit_id', b.entity_id::text,
      'benefit_code', b.data ->> 'benefit_code',
      'review_date', b.data ->> 'next_review_date',
      'site_id', b.site_id) AS x
    FROM public.register_records b
    WHERE b.register_key = 'benefits_realization' AND b.is_current AND b.state <> 'voided'
      AND (b.data ->> 'next_review_date') ~ '^\d{4}-\d{2}-\d{2}$'
      AND (b.data ->> 'next_review_date')::date <= current_date
      AND actor::text IN (b.data ->> 'business_owner', b.data ->> 'owner_after_closure')
      AND NOT EXISTS (
        SELECT 1 FROM public.register_records r
        WHERE r.register_key = 'benefit_reviews' AND r.is_current AND r.state <> 'voided'
          AND r.data ->> 'benefit_id' = b.entity_id::text
          AND (r.data ->> 'review_date') ~ '^\d{4}-\d{2}-\d{2}$'
          AND (r.data ->> 'review_date')::date >= (b.data ->> 'next_review_date')::date)
  ) s;
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'risk_entity_id', r.risk_entity_id, 'strategy', r.strategy,
      'status', r.status, 'due_date', r.due_date, 'site_id', r.site_id)
      ORDER BY r.due_date, r.id), '[]'::jsonb)
    INTO risks
  FROM public.pmo_risk_responses r
  WHERE r.owner_id = actor AND r.due_date < current_date
    AND r.status IN ('planned', 'in_progress');
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', e.id, 'subject_key', e.subject_key, 'title_en', e.title_en,
      'title_ar', e.title_ar, 'severity', e.severity, 'status', e.status,
      'sla_due_at', e.sla_due_at) ORDER BY e.sla_due_at NULLS LAST, e.id), '[]'::jsonb)
    INTO exceptions
  FROM public.pmo_control_tower_exceptions e
  WHERE e.owner_id = actor AND e.status <> 'resolved';
  RETURN jsonb_build_object(
    'benefit_reviews', jsonb_build_object('items', benefits, 'count', jsonb_array_length(benefits)),
    'risk_escalations', risks,
    'risk_count', jsonb_array_length(risks),
    'tower_exceptions', exceptions,
    'tower_count', jsonb_array_length(exceptions));
END $$;

DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['my_day_pmo_json()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','sham_definer','pmis_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

-- DOM-19 repair: definer owner for every door; sham_app EXECUTE only for
-- entry doors (API/job-called), internal helpers stay owner-only.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = ANY (ARRAY['my_day_pmo_json'])
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC', r.proname, r.args);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%I(%s) OWNER TO sham_definer', r.proname, r.args);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_definer', r.proname, r.args);
    END IF;
    IF r.proname = ANY (ARRAY['my_day_pmo_json'])
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_app', r.proname, r.args);
    END IF;
  END LOOP;
END $$;
