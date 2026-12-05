-- 4179_hlc_gecol_link_pick: a user-picked procurement link sticks (AH-71 G-B14).
-- Mirror: db/sql/4179_hlc_gecol_link_pick.sql (kept identical to prisma/migrations/4179_hlc_gecol_link_pick/migration.sql).
--
-- The conflict: hlc.procurement_record_id (and, from 4176, gecol.procurement_record_id) is both a declared pickable link
-- (register_links, 0409/1080) and system-overwritten on every entry write by reg_hlc_link_pr() / reg_gecol_link_pr(). A value picked
-- for the link was derived over and did not stick. Resolution, both halves of it:
--   * The picker already reflects the auto-derived set: the field is hidden in the form (hlc since 0042, gecol from 4178) and the
--     save path refuses a typed derived value with a clear field_read_only (Q45), never silently; the L1 names requests through the
--     purchase-requests panel (hlc_set_pr_links / gecol_set_pr_links), which shows the auto-derived set and lets the L1 choose within it.
--   * The mechanism now ADOPTS a valid explicit pick: on an entry write where procurement_record_id CHANGED, if it names a valid
--     Procurement record of the site (scope HLC for hlc, any scope for gecol; non-voided, non-cancelled), the named set becomes
--     exactly that request and the link derives from it. An invalid pick is ignored and the set derives as before.
--   * The new-version copy keeps an adopted pick: hlc_pr_links_copy() / gecol_pr_links_copy() copy the inherited set only while the
--     new version names nothing yet (an adopted pick wins over the inherited set).
--   * register_link_options() is NOT changed: the generic picker is never rendered for a derived field (the form hides it, the drawer
--     skips hidden/read-only fields), so changing it would risk the link catalogue screens for zero user-facing gain.
--   * On INSERT there is no pick to adopt: the field is hidden and the save path refuses a typed derived value, so a pick can only
--     arrive on an entry write of an existing record; the links row could not be written before the parent row exists in any case.
--     The set-picker panel is the creation-time path (create the record, then name its requests).
--
-- Additive in effect: two function bodies gain the adoption block, two copy functions gain the guard. No table, no trigger, no grant,
-- no permission change; nothing is deleted.
SELECT set_config('app.region_ids', '*', true);

-- ---------------------------------------------------------------------------------------------------------------------
-- 1. HLC: adopt a valid explicit pick of the link (062 body, plus the adoption block)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION reg_hlc_link_pr() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; links uuid[]; out jsonb := '{}'::jsonb; pick uuid; pick_ent uuid;
BEGIN
  IF NEW.site_id IS NULL THEN RETURN NEW; END IF;
  IF NOT (NEW.state = 'entry' OR (TG_OP = 'UPDATE' AND OLD.state = 'entry')) THEN RETURN NEW; END IF;
  links := CASE WHEN TG_OP = 'INSERT' THEN ARRAY[]::uuid[] ELSE public.hlc_links_of(NEW.id) END;
  IF cardinality(links) = 0 AND TG_OP = 'INSERT' AND NEW.supersedes_id IS NOT NULL THEN links := public.hlc_links_of(NEW.supersedes_id); END IF;   -- copied after the insert
  -- 4179 (G-B14): a valid explicit pick sticks. On an entry write where procurement_record_id changed, if it names a non-voided,
  -- non-cancelled scope-HLC Procurement record of the site, the named set becomes exactly that request. An invalid pick is ignored
  -- and the set derives as before. (An unapproved pick sticks in the set, not in the data: the strip below still applies, and the
  -- data follows once the request is approved -- the same as a named-but-unapproved request from the panel.)
  IF TG_OP = 'UPDATE' AND (NEW.data ->> 'procurement_record_id') IS DISTINCT FROM (OLD.data ->> 'procurement_record_id') THEN
    pick := CASE WHEN (NEW.data ->> 'procurement_record_id') ~* '^[0-9a-f-]{36}$' THEN (NEW.data ->> 'procurement_record_id')::uuid END;
    IF pick IS NOT NULL THEN
      SELECT p.entity_id INTO pick_ent FROM public.register_records p
      WHERE p.id = pick AND p.register_key = 'procurement' AND p.site_id = NEW.site_id AND p.state <> 'voided';
      IF pick_ent IS NOT NULL AND EXISTS (SELECT 1 FROM public.register_records p2
          WHERE p2.entity_id = pick_ent AND p2.register_key = 'procurement' AND p2.site_id = NEW.site_id AND p2.state <> 'voided'
            AND p2.data ->> 'scope' = 'HLC' AND NOT public.proc_order_cancelled(p2.data ->> 'order_status')) THEN
        DELETE FROM public.hlc_pr_links WHERE hlc_record_id = NEW.id;
        INSERT INTO public.hlc_pr_links (hlc_record_id, procurement_entity_id, site_id, region_id, created_by)
        VALUES (NEW.id, pick_ent, NEW.site_id, NEW.region_id, public.app_actor())
        ON CONFLICT DO NOTHING;
        links := ARRAY[pick_ent];
      END IF;
    END IF;
  END IF;
  SELECT * INTO s FROM public.hlc_pr_status(NEW.site_id, links);
  IF s.n_approved > 0 THEN
    IF s.n = 1 THEN
      out := jsonb_build_object('procurement_record_id', s.last_record::text, 'pr_no', s.pr_list, 'hlc_approval_date', s.last_date::text);
    ELSE
      out := jsonb_build_object('pr_no', s.pr_list);
      IF s.complete THEN out := out || jsonb_build_object('procurement_record_id', s.last_record::text, 'hlc_approval_date', s.last_date::text); END IF;
    END IF;
  END IF;
  NEW.data := (NEW.data - 'procurement_record_id' - 'pr_no' - 'hlc_approval_date') || jsonb_strip_nulls(out);
  RETURN NEW;
END $$;

-- A new HLC version names the same requests as the version it replaces -- unless it already names some (an adopted pick wins).
CREATE OR REPLACE FUNCTION hlc_pr_links_copy() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.hlc_pr_links l WHERE l.hlc_record_id = NEW.id) THEN RETURN NULL; END IF;
  INSERT INTO public.hlc_pr_links (hlc_record_id, procurement_entity_id, site_id, region_id, created_by)
  SELECT NEW.id, l.procurement_entity_id, NEW.site_id, NEW.region_id, NEW.created_by FROM public.hlc_pr_links l WHERE l.hlc_record_id = NEW.supersedes_id
  ON CONFLICT DO NOTHING;
  RETURN NULL;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- 2. GECOL: adopt a valid explicit pick of the link (4178 body, plus the adoption block)
-- ---------------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION reg_gecol_link_pr() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; links uuid[]; pick uuid; pick_ent uuid;
BEGIN
  IF NEW.site_id IS NULL THEN RETURN NEW; END IF;
  IF NOT (NEW.state = 'entry' OR (TG_OP = 'UPDATE' AND OLD.state = 'entry')) THEN RETURN NEW; END IF;
  links := CASE WHEN TG_OP = 'INSERT' THEN ARRAY[]::uuid[] ELSE public.gecol_links_of(NEW.id) END;
  IF cardinality(links) = 0 AND TG_OP = 'INSERT' AND NEW.supersedes_id IS NOT NULL THEN links := public.gecol_links_of(NEW.supersedes_id); END IF;   -- copied after the insert
  -- 4179 (G-B14): a valid explicit pick sticks. On an entry write where procurement_record_id changed, if it names a non-voided,
  -- non-cancelled Procurement record of the site (any scope, Q56), the named set becomes exactly that request. An invalid pick is
  -- ignored and the set derives as before. (No strip here, unlike HLC: the pick stays visible in the data until the set derives, Q56.)
  IF TG_OP = 'UPDATE' AND (NEW.data ->> 'procurement_record_id') IS DISTINCT FROM (OLD.data ->> 'procurement_record_id') THEN
    pick := CASE WHEN (NEW.data ->> 'procurement_record_id') ~* '^[0-9a-f-]{36}$' THEN (NEW.data ->> 'procurement_record_id')::uuid END;
    IF pick IS NOT NULL THEN
      SELECT p.entity_id INTO pick_ent FROM public.register_records p
      WHERE p.id = pick AND p.register_key = 'procurement' AND p.site_id = NEW.site_id AND p.state <> 'voided';
      IF pick_ent IS NOT NULL AND EXISTS (SELECT 1 FROM public.register_records p2
          WHERE p2.entity_id = pick_ent AND p2.register_key = 'procurement' AND p2.site_id = NEW.site_id AND p2.state <> 'voided'
            AND NOT public.proc_order_cancelled(p2.data ->> 'order_status')) THEN
        DELETE FROM public.gecol_pr_links WHERE gecol_record_id = NEW.id;
        INSERT INTO public.gecol_pr_links (gecol_record_id, procurement_entity_id, site_id, region_id, created_by)
        VALUES (NEW.id, pick_ent, NEW.site_id, NEW.region_id, public.app_actor())
        ON CONFLICT DO NOTHING;
        links := ARRAY[pick_ent];
      END IF;
    END IF;
  END IF;
  SELECT * INTO s FROM public.gecol_pr_status(NEW.site_id, links);
  IF s.n_approved > 0 THEN
    IF s.n = 1 THEN
      NEW.data := NEW.data || jsonb_build_object('procurement_record_id', s.last_record::text, 'pr_no', s.pr_list);
    ELSE
      NEW.data := NEW.data || jsonb_build_object('pr_no', s.pr_list);
      IF s.complete THEN NEW.data := NEW.data || jsonb_build_object('procurement_record_id', s.last_record::text); END IF;
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- A new GECOL version names the same requests as the version it replaces -- unless it already names some (an adopted pick wins).
CREATE OR REPLACE FUNCTION gecol_pr_links_copy() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.gecol_pr_links l WHERE l.gecol_record_id = NEW.id) THEN RETURN NULL; END IF;
  INSERT INTO public.gecol_pr_links (gecol_record_id, procurement_entity_id, site_id, region_id, created_by)
  SELECT NEW.id, l.procurement_entity_id, NEW.site_id, NEW.region_id, NEW.created_by FROM public.gecol_pr_links l WHERE l.gecol_record_id = NEW.supersedes_id
  ON CONFLICT DO NOTHING;
  RETURN NULL;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('hlc_gecol_link_pick_applied', 'register_definitions', NULL,
        jsonb_build_object('adopt', 'a valid explicit procurement_record_id pick becomes the named set (hlc scope HLC, gecol any scope)',
                           'copy_guard', 'a new version keeps an adopted pick over the inherited set',
                           'not_changed', 'register_link_options() (never rendered for a derived field)'),
        'Migration 4179 (AH-71 G-B14): a user-picked procurement link sticks.');

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['reg_hlc_link_pr()', 'hlc_pr_links_copy()', 'reg_gecol_link_pr()', 'gecol_pr_links_copy()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
END $$;
