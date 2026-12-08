-- 1981_register_dashboard_cards (contract 0.15.1981, FINAL-S1): a dashboard card per register, and the checklist gate covers it.
-- Mirror: db/sql/1981_register_dashboard_cards.sql (kept identical).
--
-- One card per enabled, active register joins the dashboard card catalogue, so every register can be shown, hidden and ordered per tab in
-- Settings > Dashboard like every other card, and a NEW register has its dashboard card the moment it exists (new-register checklist,
-- FINAL-S1). Design: the catalogue function of 0108 stays static and IMMUTABLE (card migrations patch its text; a register card is data,
-- not code). The reader dashboard_settings_json() and the writer admin_save_dashboard_settings() are patched by their stored text (the
-- 1365 pattern: idempotent, raises on an unexpected shape, owner and grants kept) so the catalogue the API returns and the card codes the
-- writer accepts both include register_dashboard_cards().
-- dashboard_register_card(keys) is a narrow SECURITY DEFINER counter: per register the current approved records and the records still in
-- the approval path, region-filtered for the caller (app_region_read, as derive_values of 0363 does); the API asks it only for the
-- registers whose module the caller may view. No table, no data, no grant, no role and no permission change.

CREATE OR REPLACE FUNCTION register_dashboard_cards() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('code', 'register_' || d.register_key, 'label_en', d.name_en,
                  'label_ar', coalesce(nullif(btrim(d.name_ar), ''), d.name_en)) ORDER BY d.sort_order, d.register_key), '[]'::jsonb)
  FROM public.register_definitions d
  WHERE d.enabled AND d.is_active);
END $$;
REVOKE ALL ON FUNCTION register_dashboard_cards() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION register_dashboard_cards() TO pmis_app;

CREATE OR REPLACE FUNCTION dashboard_register_card(p_keys text[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: a signed-in person or a signed job
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object(
             'register_key', d.register_key,
             'name_en', d.name_en,
             'name_ar', coalesce(nullif(btrim(d.name_ar), ''), d.name_en),
             'module_key', d.module_key,
             'approved', (SELECT count(*) FROM public.register_records r WHERE r.register_key = d.register_key AND r.is_current
                           AND r.state = 'approved' AND r.voided_at IS NULL AND public.app_region_read(r.is_global, r.region_id)),
             'in_progress', (SELECT count(*) FROM public.register_records r WHERE r.register_key = d.register_key
                              AND r.state IN ('entry', 'in_review', 'in_approval') AND r.voided_at IS NULL
                              AND public.app_region_read(r.is_global, r.region_id)))
           ORDER BY d.sort_order, d.register_key)
    FROM public.register_definitions d
    WHERE d.enabled AND d.is_active AND d.register_key = ANY (p_keys)), '[]'::jsonb);
END
$$;
REVOKE ALL ON FUNCTION dashboard_register_card(text[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION dashboard_register_card(text[]) TO pmis_app;

-- The reader appends the register cards to the catalogue it returns (the 1365 patch pattern).
DO $$
DECLARE def text; anchor text := '''catalogue'', cat);';
BEGIN
  def := pg_get_functiondef('public.dashboard_settings_json()'::regprocedure);
  IF position('register_dashboard_cards' IN def) > 0 THEN RETURN; END IF;
  IF (length(def) - length(replace(def, anchor, ''))) <> length(anchor) THEN
    RAISE EXCEPTION '1981_register_dashboard_cards: dashboard_settings_json() text has not the expected shape';
  END IF;
  EXECUTE replace(def, anchor, '''catalogue'', jsonb_set(cat, ''{cards}'', (cat -> ''cards'') || public.register_dashboard_cards()));');
END $$;

-- The writer accepts the register card codes in the order, hidden, half and sections lists (they all validate against `cards`).
DO $$
DECLARE def text; anchor text := 'INTO cards FROM jsonb_array_elements(cat -> ''cards'') e;';
BEGIN
  def := pg_get_functiondef('public.admin_save_dashboard_settings(jsonb,text,integer)'::regprocedure);
  IF position('register_dashboard_cards' IN def) > 0 THEN RETURN; END IF;
  IF (length(def) - length(replace(def, anchor, ''))) <> length(anchor) THEN
    RAISE EXCEPTION '1981_register_dashboard_cards: admin_save_dashboard_settings() text has not the expected shape';
  END IF;
  EXECUTE replace(def, anchor, 'INTO cards FROM jsonb_array_elements((cat -> ''cards'') || public.register_dashboard_cards()) e;');
END $$;
