-- 5069_ml02_auto_snag_link (ML-02): the snag that alert_auto_snag (1368) raises now links back to the register record that raised it.
-- Mirror: db/sql/5069_ml02_auto_snag_link.sql (kept identical to prisma/migrations/5069_ml02_auto_snag_link/migration.sql).
--
-- 1368 wrote the snag without register_entity_id, so the link mechanism that already exists (snags.service.ts SNAG_SELECT reads the record
-- through register_entity_id; entity-related.service.ts resolves the record from it) could never find the source record of an auto-raised snag.
-- The fix is one column: register_entity_id = rec.entity_id (the logical record id, not rec.id, which is the version id).
--
-- One guard rides with it: snags_register_entity_key (0056) allows at most ONE snag per register record. The (rule, 'autosnag', record) memory
-- row already stops the same rule raising twice, but a second rule — or a hand-raised snag — can already link the record, and then the INSERT
-- would raise a unique violation and abort the whole daily alert_rules_run transaction. When a snag already links to the record, alert_auto_snag
-- now returns NULL and raises nothing, in the same style as its other early returns.
--
-- The 1368 header line "It does not write to the register record (no snag link is filled)" is superseded by this migration; the old migration is
-- left untouched. No table, no new grant, no setting.

-- 1. the snag writer of the daily run, redefined wholesale (1368 §2) with the link column and the already-linked guard
CREATE OR REPLACE FUNCTION alert_auto_snag(p_rule uuid, p_record uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  r public.alert_rules; cfg jsonb; rec public.register_records; si public.sites; st public.snag_types; sc text; sev text; who uuid := public.system_user_id(); sid uuid; lbl text; res text;
BEGIN
  SELECT * INTO r FROM public.alert_rules x WHERE x.id = p_rule AND x.enabled AND x.kind = 'result_failed';
  IF NOT FOUND THEN RETURN NULL; END IF;
  cfg := r.params -> 'auto_snag';
  IF cfg IS NULL OR jsonb_typeof(cfg) <> 'object' THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM public.alert_rule_fires f WHERE f.rule_id = r.id AND f.period_key = 'autosnag' AND f.target = p_record::text) THEN RETURN NULL; END IF;
  SELECT * INTO rec FROM public.register_records x WHERE x.id = p_record AND x.register_key = r.params ->> 'register_key' AND x.is_current AND x.state <> 'voided';
  IF NOT FOUND OR rec.site_id IS NULL THEN RETURN NULL; END IF;
  IF EXISTS (SELECT 1 FROM public.snags s WHERE s.register_entity_id = rec.entity_id) THEN RETURN NULL; END IF;
  SELECT * INTO si FROM public.sites x WHERE x.id = rec.site_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  SELECT * INTO st FROM public.snag_types x WHERE x.code = cfg ->> 'snag_type' AND x.is_active;
  sc := upper(coalesce(cfg ->> 'scope', ''));
  sev := public.qc_severity_code(cfg ->> 'severity');
  IF st.id IS NULL OR sev IS NULL OR sc NOT IN ('CW', 'TE') OR (st.stream IS NOT NULL AND st.stream <> sc) THEN RETURN NULL; END IF;
  lbl := coalesce(public.reg_label(rec.id), rec.id::text);
  res := coalesce(rec.data ->> (r.params ->> 'field_code'), '');
  INSERT INTO public.snags (site_id, region_id, snag_type_id, scope, description, title, severity, status, raised_by, found_by, raised_at, updated_at, register_entity_id)
  VALUES (si.id, si.region_id, st.id, sc,
          'Raised automatically by the alert rule ' || r.code || ' from ' || lbl || ' (register ' || (r.params ->> 'register_key') || ', result ' || res || ').',
          left('Failed result: ' || lbl, 200), sev, 'open', who, who, clock_timestamp(), clock_timestamp(), rec.entity_id)
  RETURNING id INTO sid;
  INSERT INTO public.alert_rule_fires (rule_id, period_key, target) VALUES (r.id, 'autosnag', p_record::text) ON CONFLICT DO NOTHING;
  INSERT INTO public.audit_log (action, entity_type, entity_id, site_id, region_id, before, after, reason, actor_id)
  VALUES ('snag_raise', 'snag', sid::text, si.id, si.region_id, NULL, public.qc_snag_snap(sid), left('automatic, rule ' || r.code, 2000), who);
  PERFORM public.qc_notify_level(sid, 'entry', NULL, 'snag_raised', 'A snag waits for photos of the fix');
  RETURN sid;
END $$;

DO $$
BEGIN
  ALTER FUNCTION alert_auto_snag(uuid, uuid) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION alert_auto_snag(uuid, uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION alert_auto_snag(uuid, uuid) TO pmis_definer;
END $$;
