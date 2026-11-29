-- 1762_automation_links_health: Settings > Data > Automation and links health (S4). Additive: two functions and one trigger, no table, no new setting, no grant of a role changes.
-- Mirror: db/sql/1762_automation_links_health.sql (kept identical to prisma/migrations/1762_automation_links_health/migration.sql).
--
-- Reuses register_link_health (0855, the orphan and empty counts), the auto-fill rules of `registers.link_derive` (0857) and the link catalogue (0713: `register_links.enforce`
-- is the switch that already checks a link in entry, saved by admin_register_link_catalogue_save, audited).
--   1. automation_health(limit): System Admin only, read only. `links`: the link health rows plus `voided_rows` (the link names a record whose current version is voided), the
--      `enforce` switch and a `clean` flag (no orphan row). `rules`: each auto-fill rule with a status: ok, disabled, link_missing (not declared or switched off), field_missing
--      (a field was removed), never_copies (the linked register has no value in that field yet) and `pending_rows` (records that hold the link and still have the field empty).
--      `summary`: counts for the cards.
--   2. link_enforce_clean_guard(): a BEFORE UPDATE OF enforce trigger on register_links. A link goes from OFF to ON only when no current record names a record that does not exist
--      (a clean report, 23514 otherwise). Switching OFF, and every other change of a link, is unchanged.
CREATE OR REPLACE FUNCTION link_orphan_count(p_register text, p_field text, p_target text) RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT count(*)::int FROM public.register_records r
   WHERE r.register_key = p_register AND r.is_current AND r.state <> 'voided' AND coalesce(r.data ->> p_field, '') <> ''
     AND NOT EXISTS (SELECT 1 FROM public.register_records t WHERE t.register_key = p_target AND t.is_current
                       AND (t.entity_id::text = r.data ->> p_field OR t.id::text = r.data ->> p_field))
$$;

CREATE OR REPLACE FUNCTION link_enforce_clean_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF NEW.enforce AND NOT OLD.enforce AND public.link_orphan_count(NEW.register_key, NEW.field_code, NEW.target_register) > 0 THEN
    RAISE EXCEPTION 'The link % of % still has records that name no current record of %; fix them first.', NEW.field_code, NEW.register_key, NEW.target_register USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;

DROP TRIGGER IF EXISTS b_link_enforce_clean ON register_links;
CREATE TRIGGER b_link_enforce_clean BEFORE UPDATE OF enforce ON register_links FOR EACH ROW EXECUTE FUNCTION link_enforce_clean_guard();

CREATE OR REPLACE FUNCTION automation_health(p_limit integer DEFAULT 20) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  h jsonb; l jsonb; links jsonb := '[]'::jsonb; rules jsonb := '[]'::jsonb; r jsonb; 
  tr text; st text; n_never integer; n_pend integer; n_void integer; n_orph integer := 0; n_empty integer := 0; n_bad_rules integer := 0; ft text; tt text; on_it boolean; vals integer;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    RAISE EXCEPTION 'Only a System Admin reads the automation health.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  h := public.register_link_health(p_limit);
  FOR l IN SELECT e FROM jsonb_array_elements(h -> 'items') e LOOP
    SELECT count(*) INTO n_void FROM public.register_records s
     WHERE s.register_key = l ->> 'register_key' AND s.is_current AND s.state <> 'voided' AND coalesce(s.data ->> (l ->> 'field_code'), '') <> ''
       AND EXISTS (SELECT 1 FROM public.register_records t WHERE t.register_key = l ->> 'target_register' AND t.is_current AND t.state = 'voided'
                    AND (t.entity_id::text = s.data ->> (l ->> 'field_code') OR t.id::text = s.data ->> (l ->> 'field_code')))
       AND NOT EXISTS (SELECT 1 FROM public.register_records t WHERE t.register_key = l ->> 'target_register' AND t.is_current AND t.state <> 'voided'
                    AND (t.entity_id::text = s.data ->> (l ->> 'field_code') OR t.id::text = s.data ->> (l ->> 'field_code')));
    SELECT k.enforce INTO on_it FROM public.register_links k WHERE k.register_key = l ->> 'register_key' AND k.field_code = l ->> 'field_code';
    n_orph := n_orph + (l ->> 'orphan_rows')::int; n_empty := n_empty + (l ->> 'empty_rows')::int;
    links := links || jsonb_build_array(l || jsonb_build_object('voided_rows', n_void, 'enforce', coalesce(on_it, false), 'clean', (l ->> 'orphan_rows')::int = 0));
  END LOOP;
  FOR r IN SELECT e FROM jsonb_array_elements(coalesce((public.link_derive_json() -> 'rules'), '[]'::jsonb)) e LOOP
    st := 'ok'; n_never := 0; n_pend := 0; vals := 0;
    SELECT k.target_register INTO tr FROM public.register_links k WHERE k.register_key = r ->> 'register_key' AND k.field_code = r ->> 'field' AND k.is_active;
    IF tr IS NULL THEN st := 'link_missing';
    ELSE
      SELECT f.field_type INTO ft FROM public.register_fields f WHERE f.register_key = tr AND f.code = r ->> 'from_field';
      SELECT f.field_type INTO tt FROM public.register_fields f WHERE f.register_key = r ->> 'register_key' AND f.code = r ->> 'to_field';
      IF ft IS NULL OR tt IS NULL THEN st := 'field_missing';
      ELSE
        SELECT count(*) INTO vals FROM public.register_records t WHERE t.register_key = tr AND t.is_current AND t.state <> 'voided' AND coalesce(t.data ->> (r ->> 'from_field'), '') <> '';
        SELECT count(*) INTO n_pend FROM public.register_records s
         WHERE s.register_key = r ->> 'register_key' AND s.is_current AND s.state <> 'voided' AND coalesce(s.data ->> (r ->> 'field'), '') <> '' AND coalesce(s.data ->> (r ->> 'to_field'), '') = ''
           AND EXISTS (SELECT 1 FROM public.register_records t WHERE t.register_key = tr AND t.is_current AND t.state <> 'voided'
                        AND (t.entity_id::text = s.data ->> (r ->> 'field') OR t.id::text = s.data ->> (r ->> 'field')) AND coalesce(t.data ->> (r ->> 'from_field'), '') <> '');
        IF vals = 0 THEN st := 'never_copies'; END IF;
      END IF;
    END IF;
    IF NOT coalesce((r ->> 'enabled')::boolean, true) THEN st := 'disabled'; END IF;
    IF st IN ('link_missing', 'field_missing', 'never_copies') THEN n_bad_rules := n_bad_rules + 1; END IF;
    rules := rules || jsonb_build_array(r || jsonb_build_object('status', st, 'pending_rows', n_pend));
  END LOOP;
  RETURN jsonb_build_object('links', links, 'rules', rules,
    'summary', jsonb_build_object('links', jsonb_array_length(links), 'orphan_rows', n_orph, 'empty_rows', n_empty, 'rules', jsonb_array_length(rules), 'rules_attention', n_bad_rules,
      'enforced', (SELECT count(*) FROM public.register_links k WHERE k.enforce AND k.is_active)));
END
$$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['link_orphan_count(text,text,text)', 'link_enforce_clean_guard()', 'automation_health(integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['automation_health(integer)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;
