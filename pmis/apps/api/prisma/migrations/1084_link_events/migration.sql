-- 1084 (LH-17, R3-32): link events in History. Each link added or removed is one audit row for EACH end of the link, in the audit mechanism that already feeds
-- the History tab (audit_log -> audit_field_changes). Additive. Stacked on 0922 (record_links, record_links_sync). No permission, RLS or grant change on an existing table.
--   * record_links_wanted(register, entity): the links the register fields say should exist (the select the sync already used, now a function).
--   * record_links_sync() becomes a diff: it deletes only the rows no longer wanted and inserts only the new ones, so an unchanged link is never touched.
--     (Before, every save deleted and re-inserted the links of the record, which would log a false remove and add each time.)
--   * record_link_audit(): AFTER INSERT / DELETE on record_links. For each end it writes record_link_added / record_link_removed with the field `link` and a
--     text "<other record label> (<link type>, outgoing|incoming)". Skipped without a signed-in actor and while seeding (migrations, backfill, data reset).
--     The label comes from entity_ref; a record the actor cannot read is described by its kind only.
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION record_links_wanted(p_register text, p_entity uuid) RETURNS TABLE (from_id uuid, to_id uuid, source_ref text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT r.entity_id, (r.data ->> k.field_code)::uuid, k.register_key || '.' || k.field_code
    FROM (SELECT DISTINCT ON (x.entity_id) x.* FROM public.register_records x
           WHERE x.state <> 'voided' AND (p_entity IS NULL OR x.entity_id = p_entity) AND (p_register IS NULL OR x.register_key = p_register)
           ORDER BY x.entity_id, x.is_current DESC, x.version_no DESC) r
    JOIN public.register_links k ON k.register_key = r.register_key AND k.is_active
   WHERE (r.data ->> k.field_code) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
$$;

-- grant-gate: internal worker, called only from the two definer triggers and the door
CREATE OR REPLACE FUNCTION record_links_sync_worker(p_register text, p_entity uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  DELETE FROM public.record_links l
   WHERE l.link_type = 'register_field'
     AND (p_entity IS NULL OR l.from_id = p_entity)
     AND (p_register IS NULL OR split_part(l.source_ref, '.', 1) = p_register)
     AND NOT EXISTS (SELECT 1 FROM public.record_links_wanted(p_register, p_entity) w
                      WHERE w.from_id = l.from_id AND w.to_id = l.to_id AND w.source_ref = l.source_ref);
  INSERT INTO public.record_links (link_type, from_kind, from_id, to_kind, to_id, source_ref)
  SELECT 'register_field', 'register_record', w.from_id, 'register_record', w.to_id, w.source_ref
    FROM public.record_links_wanted(p_register, p_entity) w
  ON CONFLICT DO NOTHING;
END $$;

CREATE OR REPLACE FUNCTION record_links_sync(p_register text, p_entity uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'record_links_sync' THEN RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: only the record_links_sync job
  PERFORM public.record_links_sync_worker(p_register, p_entity);
END $$;

CREATE OR REPLACE FUNCTION record_link_audit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  r public.record_links%ROWTYPE; act text; tname text; side int; k text; i uuid; ok text; oth_id uuid; lbl text; s uuid; txt text;
  rid uuid; rk text; eid text; extra jsonb;
BEGIN
  IF public.app_is_seeding() OR public.app_actor() IS NULL THEN RETURN NULL; END IF;
  IF TG_OP = 'INSERT' THEN r := NEW; act := 'record_link_added'; ELSE r := OLD; act := 'record_link_removed'; END IF;
  SELECT coalesce(t.name_en, t.code) INTO tname FROM public.link_types t WHERE t.code = r.link_type;
  FOR side IN 1..2 LOOP
    IF side = 1 THEN k := r.from_kind; i := r.from_id; ok := r.to_kind; oth_id := r.to_id;
    ELSE k := r.to_kind; i := r.to_id; ok := r.from_kind; oth_id := r.from_id; END IF;
    SELECT e.label INTO lbl FROM public.entity_ref(ok, oth_id) e;
    SELECT e.site_id INTO s FROM public.entity_ref(k, i) e;
    txt := coalesce(lbl, ok) || ' (' || coalesce(tname, r.link_type) || ', ' || CASE side WHEN 1 THEN 'outgoing' ELSE 'incoming' END || ')';
    -- The module key of the row (what the scoped History and Audit Log readers filter on) is derived by audit_log_fill from the entity of THIS end, never from the
    -- other end: a reader needs the right on the module of the record whose History shows the event. A register record is written under its current version row
    -- (the key the register audit rows use) with `register` and `entity_id` in the payload so the module and the History key resolve; any other kind uses
    -- the entity-to-module map of the setting logs.audit.entity_modules, and a kind with no module stays visible to full readers only.
    eid := i::text; extra := '{}'::jsonb;
    IF k = 'register_record' THEN
      SELECT x.id, x.register_key INTO rid, rk FROM public.register_records x WHERE x.entity_id = i ORDER BY x.is_current DESC, x.version_no DESC LIMIT 1;
      IF rid IS NOT NULL THEN eid := rid::text; extra := jsonb_build_object('register', rk, 'entity_id', i); END IF;
    END IF;
    PERFORM public.log_audit_write(act, k, eid,
      CASE WHEN TG_OP = 'DELETE' THEN jsonb_build_object('link', txt) || extra END,
      CASE WHEN TG_OP = 'INSERT' THEN jsonb_build_object('link', txt) || extra END,
      NULL, s, NULL);
  END LOOP;
  RETURN NULL;
END $$;
-- `register` and `entity_id` only route the row (module, History key): they are never shown as field changes. Additive: appended to the ignore list once.
UPDATE settings SET value = value || (SELECT coalesce(jsonb_agg(k), '[]'::jsonb) FROM unnest(ARRAY['register', 'entity_id']) k WHERE NOT value ? k), updated_at = now()
 WHERE key = 'logs.field_changes.ignore_keys' AND jsonb_typeof(value) = 'array';

DROP TRIGGER IF EXISTS z_record_link_audit ON record_links;
CREATE TRIGGER z_record_link_audit AFTER INSERT OR DELETE ON record_links
  FOR EACH ROW EXECUTE FUNCTION record_link_audit();

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['record_links_wanted(text,uuid)', 'record_links_sync_worker(text,uuid)', 'record_link_audit()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
END $$;
