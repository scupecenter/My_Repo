-- N-109 (review backlog): the regions are managed in Registers > Lists like any other critical list (Ahmed, relayed 2026-11-28).
-- The ids stay integers (RLS compares integers) and the seven existing ids keep their meaning. This migration only widens what
-- the table can hold and adds the list "Regions"; it does not touch any permission or access check (app_resolve_region_ids,
-- wf_actor_regions, RLS and the assignment tables are unchanged). Additive.
--   * regions gains is_active, sort_order and version (a hidden region leaves the pick lists; nothing is deleted).
--   * the list "Regions" (critical) mirrors the table: add (next free id, 1..99), edit the names (EN/AR), reorder, hide.
--   * hiding is refused while users, roles, delegations, sites, plans, SLA rules or vendors reference the region.
--   * a region is never deleted.

ALTER TABLE regions
  ADD COLUMN is_active  boolean NOT NULL DEFAULT true,
  ADD COLUMN sort_order integer NOT NULL DEFAULT 0,
  ADD COLUMN version    integer NOT NULL DEFAULT 1,
  ADD CONSTRAINT regions_id_range CHECK (id BETWEEN 1 AND 99);
UPDATE regions SET sort_order = id * 10;
CREATE UNIQUE INDEX regions_code_lower_key ON regions (lower(code));

-- where a region is used (the counts are shown to the admin when a hide is refused)
CREATE OR REPLACE FUNCTION region_references(p_region integer) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_strip_nulls(jsonb_build_object(
    'sites',       nullif((SELECT count(*) FROM public.sites WHERE region_id = p_region), 0),
    'users',       nullif((SELECT count(DISTINCT a.user_id) FROM public.user_role_assignment_regions r JOIN public.user_role_assignments a ON a.id = r.assignment_id WHERE r.region_id = p_region), 0),
    'roles',       nullif((SELECT count(*) FROM public.role_default_regions WHERE region_id = p_region), 0),
    'delegations', nullif((SELECT count(*) FROM public.delegation_regions WHERE region_id = p_region), 0),
    'plans',       nullif((SELECT count(*) FROM public.daily_plans WHERE region_id = p_region), 0),
    'sla_rules',   nullif((SELECT count(*) FROM public.sla_rules WHERE region_id = p_region), 0),
    'vendors',     nullif((SELECT count(*) FROM public.warehouse_region_vendors WHERE region_id = p_region), 0)))
$$;

-- the list
INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description)
VALUES ('Regions', 'Regions', 'المناطق', true, 'confirmed', false,
        'The regions of the network. Add, rename (EN/AR), reorder or hide here; a region in use by users, roles, sites, plans or vendors can be renamed but not hidden. Permissions keep reading the same region ids.')
ON CONFLICT (code) DO NOTHING;
INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order, is_active)
SELECT 'Regions', r.code, r.name_en, r.name_ar, r.sort_order, r.is_active FROM regions r
ON CONFLICT (catalogue_code, code) DO NOTHING;

-- the list values of "Regions" write through to the table (one place of truth: the table; the list is its editing surface)
CREATE OR REPLACE FUNCTION list_regions_sync() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE nid integer; refs jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.catalogue_code <> 'Regions' THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'a region is hidden, never deleted' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.catalogue_code <> 'Regions' THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF EXISTS (SELECT 1 FROM public.regions WHERE lower(code) = lower(NEW.code)) THEN RETURN NEW; END IF;   -- the seed above
    SELECT min(g) INTO nid FROM generate_series(1, 99) g WHERE NOT EXISTS (SELECT 1 FROM public.regions r WHERE r.id = g);
    IF nid IS NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/code', 'limit', 'The network holds up to 99 regions.')));
    END IF;
    INSERT INTO public.regions (id, code, name_en, name_ar, sort_order, is_active) VALUES (nid, NEW.code, NEW.label_en, NEW.label_ar, NEW.sort_order, NEW.is_active);
    RETURN NEW;
  END IF;
  SELECT id INTO nid FROM public.regions WHERE lower(code) = lower(NEW.code);
  IF nid IS NULL THEN RETURN NEW; END IF;
  IF OLD.is_active AND NOT NEW.is_active THEN
    refs := public.region_references(nid);
    IF refs <> '{}'::jsonb THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/is_active', 'in_use',
        'The region is used and cannot be hidden: ' || (SELECT string_agg(k || ' ' || v, ', ' ORDER BY k) FROM jsonb_each_text(refs) AS e(k, v)) || '. Move them to another region first.')));
    END IF;
  END IF;
  UPDATE public.regions SET name_en = NEW.label_en, name_ar = NEW.label_ar, sort_order = NEW.sort_order, is_active = NEW.is_active, version = version + 1 WHERE id = nid;
  RETURN NEW;
END $$;
CREATE TRIGGER list_regions_sync_t BEFORE INSERT OR UPDATE OR DELETE ON list_values FOR EACH ROW EXECUTE FUNCTION list_regions_sync();
