-- 999730_spare_parts_material_reconciliation: contractual spare parts and material
-- reconciliation inside the existing Warehouse, Contract Quantities (BOQ), movements,
-- serials, lots, audit and Outbox engines. No parallel spare-parts register or stock copy.
-- Mirror: db/sql/999730_spare_parts_material_reconciliation.sql (kept byte-identical).
--
-- WHAT THIS CHANGES
--   * Setting `om.spare_parts` = {"version":0,"enabled":false,
--     "require_contract":true,"require_site":false,"low_stock_alert":true}.
--     OFF by default; while off every spare-parts door refuses (fail closed).
--     Changed only through admin_save_om_spare_parts (System Admin, reason,
--     step-up, If-Match, audited), declared in settings_registry and guarded.
--   * warehouse_items gains spare identity only: is_spare, part_number,
--     criticality, min_stock, max_stock, reorder_point, lead_time_days.
--     Existing rows stay is_spare=false; nothing is reclassified silently.
--   * contract_boq gains material_class, contract_id, site_id and discipline
--     fields, so a BOQ line can state that it is a contractual spare for one
--     pmo_contracts row, site and discipline. Existing lines stay unclassified.
--   * warehouse_spare_allocations is the custody allocation over the existing
--     item/contract/site/project identities. It stores allocated, reserved,
--     consumed, returned and damaged quantities and the owning unit
--     (DELIVERY or OM); physical stock remains derived from wh_movements,
--     warehouse_site_qty, warehouse_serials and wh_movement_lots.
--   * warehouse_spare_transfers is append-only custody history. A transfer is
--     atomic, carries trigger_type PAC/HOTO/FAC/LEGACY_HOTO_BACKFILL, a signed
--     reference and a reason, and moves only the accepted quantity. A partial
--     transfer splits the allocation; the rejected remainder stays DELIVERY.
--   * Material reconciliation is derived live from BOQ, posted receipts,
--     issues and returns, warehouse_site_qty.installed, allocations and
--     consumption. Finalizing freezes one immutable snapshot and its lines in
--     warehouse_material_reconciliations/_lines; it never rewrites movements.
--   * Every write is audited and emitted through automation_emit_event, the one
--     existing Outbox intake. Identifiers and quantities only.
--
-- GRANTS (complete and disclosed; nothing else is granted)
--   * pmis_definer: SELECT/INSERT/UPDATE on allocations and reconciliations;
--     SELECT/INSERT on transfers and reconciliation lines; EXECUTE on doors.
--   * pmis_reset_owner: SELECT/DELETE on the four new tables (project data).
--   * sham_app/pmis_app when present: EXECUTE on doors only, no table grant.
--     All four tables have ENABLE + FORCE RLS and a definer-only policy, plus
--     restrictive project isolation on the site-bound tables.
-- 999730 verified free on main ab8e521fad8e, in migration-reservations.md and
-- among feat/om* branches on 2026-12-26. It sorts after 999711 and before the
-- 9997 policy sweep / 9998 definer patch in lexicographic order. Additive and
-- safe to repeat. No trigger is dropped and no baseline or guard is weakened.

SELECT set_config('app.region_ids', '*', true);

-- ---------------------------------------------------------------- setting
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('om.spare_parts',
        '{"version": 0, "enabled": false, "require_contract": true, "require_site": false, "low_stock_alert": true}'::jsonb,
        'O&M spare parts (999730): switch (off by default), contract/site requirements and low-stock alerts. Changed only through admin_save_om_spare_parts.',
        now())
ON CONFLICT (key) DO NOTHING;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_settings_om_spare_parts' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_settings_om_spare_parts BEFORE INSERT ON public.settings FOR EACH ROW
      WHEN (NEW.key = 'om.spare_parts') EXECUTE FUNCTION public.settings_guarded_keys();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_settings_om_spare_parts_update' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_settings_om_spare_parts_update BEFORE UPDATE ON public.settings FOR EACH ROW
      WHEN (OLD.key = 'om.spare_parts' OR NEW.key = 'om.spare_parts') EXECUTE FUNCTION public.settings_guarded_keys();
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_settings_om_spare_parts_delete' AND NOT tgisinternal) THEN
    CREATE TRIGGER b_settings_om_spare_parts_delete BEFORE DELETE ON public.settings FOR EACH ROW
      WHEN (OLD.key = 'om.spare_parts') EXECUTE FUNCTION public.settings_guarded_keys();
  END IF;
END $$;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('om.spare_parts', 'om', 'object',
   '{"version": 0, "enabled": false, "require_contract": true, "require_site": false, "low_stock_alert": true}'::jsonb,
   'admin_save_om_spare_parts', '/warehouse',
   'O&M spare parts (999730): switch (off by default), contract/site requirements, low-stock alerts.',
   'spare parts (999730): key seeded and declared in the same carrier, after the 9639 settings registry', now(), ARRAY['global'],
   '{"required_keys":["version","enabled","require_contract","require_site","low_stock_alert"]}'::jsonb,
   '{"control":"json","section":"om/spare-parts","label_en":"Spare parts","label_ar":"قطع الغيار","order":119}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/warehouse","en":"Warehouse spare parts and material reconciliation","ar":"قطع الغيار وتسوية المواد في المخزن"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------- item + BOQ identity
ALTER TABLE public.warehouse_items
  ADD COLUMN IF NOT EXISTS is_spare boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS part_number text,
  ADD COLUMN IF NOT EXISTS criticality text,
  ADD COLUMN IF NOT EXISTS min_stock numeric(14,3),
  ADD COLUMN IF NOT EXISTS max_stock numeric(14,3),
  ADD COLUMN IF NOT EXISTS reorder_point numeric(14,3),
  ADD COLUMN IF NOT EXISTS lead_time_days integer;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'warehouse_items_spare_criticality_check') THEN
    ALTER TABLE public.warehouse_items ADD CONSTRAINT warehouse_items_spare_criticality_check
      CHECK (criticality IS NULL OR criticality IN ('critical','major','minor'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'warehouse_items_spare_levels_check') THEN
    ALTER TABLE public.warehouse_items ADD CONSTRAINT warehouse_items_spare_levels_check
      CHECK ((min_stock IS NULL OR min_stock >= 0) AND (max_stock IS NULL OR max_stock >= 0)
         AND (reorder_point IS NULL OR reorder_point >= 0)
         AND (min_stock IS NULL OR max_stock IS NULL OR max_stock >= min_stock)
         AND (lead_time_days IS NULL OR lead_time_days >= 0));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS warehouse_items_spare_idx
  ON public.warehouse_items (is_spare, criticality) WHERE is_spare;

INSERT INTO public.register_fields
  (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order) VALUES
  ('contract_boq', 'material_class', 'Material Class', 'تصنيف المادة', 'list', false, false, false,
   '["Project material", "Spare part", "Consumable", "Tool"]'::jsonb, true, 'Links', 130),
  ('contract_boq', 'contract_id', 'Contract', 'العقد', 'text', false, false, false, NULL, false, 'Contract', 135),
  ('contract_boq', 'site_id', 'Site', 'الموقع', 'text', false, false, false, NULL, false, 'Links', 140),
  ('contract_boq', 'discipline', 'Discipline', 'التخصص', 'list', false, false, false,
   '["CW", "TE", "POWER", "FIBER", "FULL_SITE"]'::jsonb, true, 'Links', 150)
ON CONFLICT (register_key, code) DO NOTHING;

-- ---------------------------------------------------------------- tables
CREATE TABLE IF NOT EXISTS public.warehouse_spare_allocations (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id        uuid NOT NULL REFERENCES public.warehouse_items (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  contract_id    uuid REFERENCES public.pmo_contracts (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  site_id        uuid,
  region_id      integer,
  project_id     uuid REFERENCES public.projects (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  discipline     text NOT NULL DEFAULT 'FULL_SITE'
                 CHECK (discipline IN ('CW','TE','POWER','FIBER','FULL_SITE')),
  owning_unit    text NOT NULL DEFAULT 'DELIVERY' CHECK (owning_unit IN ('DELIVERY','OM')),
  allocated_qty  numeric(14,3) NOT NULL CHECK (allocated_qty > 0),
  reserved_qty   numeric(14,3) NOT NULL DEFAULT 0 CHECK (reserved_qty >= 0),
  consumed_qty   numeric(14,3) NOT NULL DEFAULT 0 CHECK (consumed_qty >= 0),
  returned_qty   numeric(14,3) NOT NULL DEFAULT 0 CHECK (returned_qty >= 0),
  damaged_qty    numeric(14,3) NOT NULL DEFAULT 0 CHECK (damaged_qty >= 0),
  transferred_qty numeric(14,3) NOT NULL DEFAULT 0 CHECK (transferred_qty >= 0),
  status         text NOT NULL DEFAULT 'active' CHECK (status IN ('active','closed')),
  version        integer NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by     uuid,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT warehouse_spare_allocations_site_fkey
    FOREIGN KEY (site_id, region_id) REFERENCES public.sites (id, region_id)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT warehouse_spare_allocations_site_region_check
    CHECK ((site_id IS NULL AND region_id IS NULL) OR (site_id IS NOT NULL AND region_id IS NOT NULL)),
  CONSTRAINT warehouse_spare_allocations_quantities_check
    CHECK (reserved_qty + consumed_qty + damaged_qty + transferred_qty <= allocated_qty + returned_qty)
);
ALTER TABLE public.warehouse_spare_allocations
  ADD COLUMN IF NOT EXISTS transferred_qty numeric(14,3) NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX IF NOT EXISTS warehouse_spare_allocations_active_key
  ON public.warehouse_spare_allocations
     (item_id, coalesce(contract_id::text,''), coalesce(site_id::text,''),
      discipline, owning_unit)
  WHERE status = 'active';
CREATE INDEX IF NOT EXISTS warehouse_spare_allocations_site_idx
  ON public.warehouse_spare_allocations (site_id, owning_unit, status);
CREATE INDEX IF NOT EXISTS warehouse_spare_allocations_contract_idx
  ON public.warehouse_spare_allocations (contract_id, status);
CREATE INDEX IF NOT EXISTS warehouse_spare_allocations_project_idx
  ON public.warehouse_spare_allocations (project_id, status);
COMMENT ON TABLE public.warehouse_spare_allocations IS
  '999730: contractual spare custody allocation over Warehouse items; physical stock stays derived from movements.';

CREATE TABLE IF NOT EXISTS public.warehouse_spare_transfers (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  allocation_id     uuid NOT NULL REFERENCES public.warehouse_spare_allocations (id) ON DELETE RESTRICT,
  new_allocation_id uuid REFERENCES public.warehouse_spare_allocations (id) ON DELETE RESTRICT,
  site_id           uuid,
  region_id         integer,
  project_id        uuid,
  from_unit         text NOT NULL CHECK (from_unit IN ('DELIVERY','OM')),
  to_unit           text NOT NULL CHECK (to_unit IN ('DELIVERY','OM')),
  qty               numeric(14,3) NOT NULL CHECK (qty > 0),
  trigger_type      text NOT NULL CHECK (trigger_type IN ('PAC','HOTO','FAC','LEGACY_HOTO_BACKFILL')),
  reference         text NOT NULL CHECK (char_length(btrim(reference)) BETWEEN 1 AND 500),
  reason            text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 2000),
  actor_id          uuid,
  created_at        timestamptz NOT NULL DEFAULT now(),
  CHECK (from_unit <> to_unit)
);
CREATE INDEX IF NOT EXISTS warehouse_spare_transfers_allocation_idx
  ON public.warehouse_spare_transfers (allocation_id, created_at DESC);
COMMENT ON TABLE public.warehouse_spare_transfers IS
  '999730: append-only spare custody transfer history; accepted quantity only.';

CREATE TABLE IF NOT EXISTS public.warehouse_material_reconciliations (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id       uuid,
  region_id     integer,
  project_id    uuid REFERENCES public.projects (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  contract_id   uuid REFERENCES public.pmo_contracts (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  discipline    text CHECK (discipline IS NULL OR discipline IN ('CW','TE','POWER','FIBER','FULL_SITE')),
  spare_only    boolean NOT NULL DEFAULT false,
  status        text NOT NULL DEFAULT 'final' CHECK (status IN ('final')),
  totals        jsonb NOT NULL DEFAULT '{}'::jsonb,
  variance_qty  numeric(14,3) NOT NULL DEFAULT 0,
  reason        text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 1 AND 2000),
  created_by    uuid,
  created_at    timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT warehouse_material_reconciliations_site_fkey
    FOREIGN KEY (site_id, region_id) REFERENCES public.sites (id, region_id)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT warehouse_material_reconciliations_site_region_check
    CHECK ((site_id IS NULL AND region_id IS NULL) OR (site_id IS NOT NULL AND region_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS warehouse_material_reconciliations_site_idx
  ON public.warehouse_material_reconciliations (site_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.warehouse_material_reconciliation_lines (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reconciliation_id uuid NOT NULL REFERENCES public.warehouse_material_reconciliations (id) ON DELETE RESTRICT,
  site_id          uuid,
  region_id        integer,
  project_id       uuid,
  item_id          uuid NOT NULL REFERENCES public.warehouse_items (id) ON DELETE RESTRICT,
  boq_qty          numeric(14,3) NOT NULL DEFAULT 0,
  ordered_qty      numeric(14,3) NOT NULL DEFAULT 0,
  received_qty     numeric(14,3) NOT NULL DEFAULT 0,
  issued_qty       numeric(14,3) NOT NULL DEFAULT 0,
  returned_qty     numeric(14,3) NOT NULL DEFAULT 0,
  installed_qty    numeric(14,3) NOT NULL DEFAULT 0,
  consumed_qty     numeric(14,3) NOT NULL DEFAULT 0,
  damaged_qty      numeric(14,3) NOT NULL DEFAULT 0,
  on_hand_qty      numeric(14,3) NOT NULL DEFAULT 0,
  spare_allocated_qty numeric(14,3) NOT NULL DEFAULT 0,
  spare_remaining_qty numeric(14,3) NOT NULL DEFAULT 0,
  variance_qty     numeric(14,3) NOT NULL DEFAULT 0,
  flags            jsonb NOT NULL DEFAULT '[]'::jsonb,
  UNIQUE (reconciliation_id, item_id)
);
CREATE INDEX IF NOT EXISTS warehouse_material_reconciliation_lines_item_idx
  ON public.warehouse_material_reconciliation_lines (item_id);

-- Immutable finalized snapshots and append-only transfers.
CREATE OR REPLACE FUNCTION public.om_spare_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_is_seeding() THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  RAISE EXCEPTION 'spare parts history and finalized reconciliations are immutable'
    USING ERRCODE = 'insufficient_privilege';
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['warehouse_spare_transfers',
                           'warehouse_material_reconciliations',
                           'warehouse_material_reconciliation_lines'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_trigger
                    WHERE tgname = 'b_' || t || '_immutable' AND NOT tgisinternal) THEN
      EXECUTE format(
        'CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.om_spare_immutable()',
        'b_' || t || '_immutable', t);
    END IF;
  END LOOP;
END $$;

-- FORCE RLS, definer-only tables, restrictive project isolation where site-bound.
DO $$
DECLARE t text; roles text;
BEGIN
  FOREACH t IN ARRAY ARRAY['warehouse_spare_allocations','warehouse_spare_transfers',
                           'warehouse_material_reconciliations',
                           'warehouse_material_reconciliation_lines'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
                     AND tablename=t AND policyname='rls_definer') THEN
      EXECUTE format('CREATE POLICY rls_definer ON public.%I TO pmis_definer USING (true) WITH CHECK (true)', t);
    END IF;
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app, pmis_app', t);
    END IF;
    IF to_regprocedure('public.app_project_isolation_on()') IS NOT NULL
       AND to_regprocedure('public.app_site_project_visible(uuid)') IS NOT NULL
       AND to_regprocedure('public.app_is_seeding()') IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
                         AND tablename=t AND policyname='project_isolation') THEN
      SELECT string_agg(quote_ident(rolname), ', ' ORDER BY ord) INTO roles
        FROM unnest(ARRAY['sham_app','pmis_app','sham_migrator','pmis_migrator',
                          'sham_reset_owner','pmis_reset_owner','sham_definer','pmis_definer',
                          'sham_identity_owner','pmis_identity_owner'])
             WITH ORDINALITY AS want(rolname, ord)
       WHERE EXISTS (SELECT 1 FROM pg_roles WHERE pg_roles.rolname=want.rolname);
      IF roles IS NULL THEN
        RAISE EXCEPTION '999730: no application/owner role exists for project isolation';
      END IF;
      EXECUTE format(
        'CREATE POLICY project_isolation ON public.%I AS RESTRICTIVE FOR ALL TO %s '
        'USING (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() '
        'OR site_id IS NULL OR public.app_site_project_visible(site_id)) '
        'WITH CHECK (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() '
        'OR site_id IS NULL OR public.app_site_project_visible(site_id))', t, roles);
    END IF;
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE ON public.warehouse_spare_allocations,
  public.warehouse_material_reconciliations TO pmis_definer;
GRANT SELECT, INSERT ON public.warehouse_spare_transfers,
  public.warehouse_material_reconciliation_lines TO pmis_definer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='pmis_reset_owner') THEN
    EXECUTE 'GRANT SELECT, DELETE ON public.warehouse_spare_allocations, '
      || 'public.warehouse_spare_transfers, public.warehouse_material_reconciliations, '
      || 'public.warehouse_material_reconciliation_lines TO pmis_reset_owner';
  END IF;
END $$;

-- ---------------------------------------------------------------- helpers
CREATE OR REPLACE FUNCTION public.om_spare_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key='om.spare_parts';
  RETURN jsonb_build_object(
    'enabled', coalesce((v->>'enabled')::boolean,false),
    'require_contract', coalesce((v->>'require_contract')::boolean,true),
    'require_site', coalesce((v->>'require_site')::boolean,false),
    'low_stock_alert', coalesce((v->>'low_stock_alert')::boolean,true),
    'version', coalesce((v->>'version')::int,0));
END $$;

CREATE OR REPLACE FUNCTION public.om_spare_require_enabled() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.om_spare_cfg();
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE='insufficient_privilege';
  END IF;
  IF NOT (cfg->>'enabled')::boolean THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail','Spare parts are switched off in Settings.'));
  END IF;
  RETURN cfg;
END $$;

CREATE OR REPLACE FUNCTION public.om_spare_actor_can(
  p_region integer, p_project uuid, p_action text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs integer[];
BEGIN
  IF public.app_actor() IS NULL THEN RETURN false; END IF;
  IF public.app_actor_is_system_admin() THEN RETURN true; END IF;
  regs := public.wf_actor_regions('warehouse', p_action::"PermissionAction");
  IF regs IS NOT NULL THEN
    IF p_region IS NOT NULL AND NOT (p_region = ANY(regs)) THEN RETURN false; END IF;
    IF p_region IS NULL AND cardinality(regs)=0 THEN RETURN false; END IF;
  END IF;
  IF p_project IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.project_members pm
     WHERE pm.project_id=p_project AND pm.user_id=public.app_actor()) THEN
    RETURN false;
  END IF;
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION public.om_spare_emit(
  p_event text, p_subject jsonb, p_dedupe text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE prior text := coalesce(current_setting('app.automation_emit',true),'');
BEGIN
  IF NOT public.automation_orchestration_enabled('event_intake')
     OR NOT public.automation_orchestration_enabled('outbox') THEN RETURN; END IF;
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'),'')='' THEN RETURN; END IF;
  BEGIN
    PERFORM public.automation_emit_event('om_spare_parts', p_event, p_subject, p_dedupe);
  EXCEPTION WHEN OTHERS THEN
    INSERT INTO public.automation_event_outbox
      (source,event,subject,subject_key,dedupe_key,status,attempts,last_error,available_at)
    VALUES ('om_spare_parts',p_event,p_subject,
            public.automation_event_subject_key(p_subject,p_dedupe),p_dedupe,
            'pending',0,left(SQLERRM,500),now())
    ON CONFLICT (dedupe_key) DO NOTHING;
  END;
  PERFORM set_config('app.automation_emit',prior,true);
END $$;

CREATE OR REPLACE FUNCTION public.om_spare_allocation_json(
  a public.warehouse_spare_allocations) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'id',a.id,'item_id',a.item_id,'item_code',i.item_code,'item_name',i.name,
    'part_number',i.part_number,'criticality',i.criticality,'unit',i.unit,
    'contract_id',a.contract_id,'site_id',a.site_id,'region_id',a.region_id,
    'project_id',a.project_id,'discipline',a.discipline,'owning_unit',a.owning_unit,
    'allocated_qty',a.allocated_qty,'reserved_qty',a.reserved_qty,
    'consumed_qty',a.consumed_qty,'returned_qty',a.returned_qty,
    'damaged_qty',a.damaged_qty,'transferred_qty',a.transferred_qty,
    'remaining_qty',a.allocated_qty+a.returned_qty-a.consumed_qty-a.damaged_qty-a.transferred_qty,
    'available_qty',a.allocated_qty+a.returned_qty-a.reserved_qty-a.consumed_qty-a.damaged_qty-a.transferred_qty,
    'reorder_point',i.reorder_point,'min_stock',i.min_stock,'max_stock',i.max_stock,
    'lead_time_days',i.lead_time_days,
    'low_stock', i.reorder_point IS NOT NULL AND
      (a.allocated_qty+a.returned_qty-a.reserved_qty-a.consumed_qty-a.damaged_qty-a.transferred_qty) <= i.reorder_point,
    'status',a.status,'version',a.version,'created_at',a.created_at,'updated_at',a.updated_at)
  FROM public.warehouse_items i WHERE i.id=a.item_id
$$;

-- ---------------------------------------------------------------- settings doors
CREATE OR REPLACE FUNCTION public.om_spare_parts_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL AND public.app_ctx_get('job_name') IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE='insufficient_privilege';
  END IF;
  SELECT * INTO s FROM public.settings WHERE key='om.spare_parts';
  RETURN public.om_spare_cfg() || jsonb_build_object(
    'updated_at',s.updated_at,'updated_by',s.updated_by);
END $$;

CREATE OR REPLACE FUNCTION public.admin_save_om_spare_parts(
  p_config jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int; before jsonb; after jsonb; kk text; errs jsonb := '[]'::jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'spare parts: System Admin only' USING ERRCODE='insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key='om.spare_parts' FOR UPDATE;
  cur := public.om_spare_cfg(); v := (cur->>'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN
    PERFORM public.wf_err('precondition_failed');
  END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('errors',public.reg_err_item('/','invalid','An object.')));
  END IF;
  FOR kk IN SELECT jsonb_object_keys(p_config) LOOP
    IF kk NOT IN ('enabled','require_contract','require_site','low_stock_alert') THEN
      errs := errs || public.reg_err_item('/'||kk,'unknown_key','Unknown key.');
    END IF;
  END LOOP;
  FOREACH kk IN ARRAY ARRAY['enabled','require_contract','require_site','low_stock_alert'] LOOP
    IF jsonb_typeof(p_config->kk) IS DISTINCT FROM 'boolean' THEN
      errs := errs || public.reg_err_item('/'||kk,'required','true or false.');
    END IF;
  END LOOP;
  IF jsonb_array_length(errs)>0 THEN
    PERFORM public.wf_err('validation_failed',jsonb_build_object('errors',errs));
  END IF;
  before := cur;
  INSERT INTO public.settings(key,value,description,updated_by,updated_at)
  VALUES ('om.spare_parts',jsonb_build_object(
      'version',v+1,'enabled',p_config->'enabled',
      'require_contract',p_config->'require_contract',
      'require_site',p_config->'require_site',
      'low_stock_alert',p_config->'low_stock_alert'),
    'O&M spare parts (999730): switch (off by default), contract/site requirements and low-stock alerts. Changed only through admin_save_om_spare_parts.',
    public.app_actor(),now())
  ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value,
    updated_by=EXCLUDED.updated_by, updated_at=EXCLUDED.updated_at;
  after := public.om_spare_parts_json();
  PERFORM public.log_audit_write('om_spare_parts_settings_update','setting','om.spare_parts',
    before,after-'updated_at'-'updated_by',btrim(p_reason));
  RETURN after;
END $$;

-- ---------------------------------------------------------------- allocation doors
CREATE OR REPLACE FUNCTION public.om_spare_allocations_json(p_filters jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.om_spare_cfg(); rows jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE='insufficient_privilege';
  END IF;
  IF NOT (cfg->>'enabled')::boolean THEN
    RETURN jsonb_build_object('enabled',false,'items','[]'::jsonb,'total',0);
  END IF;
  SELECT coalesce(jsonb_agg(public.om_spare_allocation_json(a)
                            ORDER BY a.owning_unit,a.created_at,a.id),'[]'::jsonb)
    INTO rows
    FROM public.warehouse_spare_allocations a
   WHERE a.status='active'
     AND (nullif(p_filters->>'site_id','') IS NULL OR a.site_id=(p_filters->>'site_id')::uuid)
     AND (nullif(p_filters->>'contract_id','') IS NULL OR a.contract_id=(p_filters->>'contract_id')::uuid)
     AND (nullif(p_filters->>'project_id','') IS NULL OR a.project_id=(p_filters->>'project_id')::uuid)
     AND (nullif(p_filters->>'owning_unit','') IS NULL OR a.owning_unit=p_filters->>'owning_unit')
     AND (nullif(p_filters->>'discipline','') IS NULL OR a.discipline=p_filters->>'discipline')
     AND public.om_spare_actor_can(a.region_id,a.project_id,'view');
  RETURN jsonb_build_object('enabled',true,'items',rows,
    'total',jsonb_array_length(rows));
END $$;

CREATE OR REPLACE FUNCTION public.om_spare_allocation_save(
  p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.om_spare_require_enabled();
  a public.warehouse_spare_allocations%ROWTYPE;
  item public.warehouse_items%ROWTYPE;
  site_row public.sites%ROWTYPE;
  alloc_id uuid := nullif(p_body->>'id','')::uuid;
  qty numeric := nullif(p_body->>'allocated_qty','')::numeric;
  reserved numeric := coalesce(nullif(p_body->>'reserved_qty','')::numeric,0);
  contract uuid := nullif(p_body->>'contract_id','')::uuid;
  site uuid := nullif(p_body->>'site_id','')::uuid;
  project uuid := nullif(p_body->>'project_id','')::uuid;
  discipline text := coalesce(nullif(p_body->>'discipline',''),'FULL_SITE');
  unit text := coalesce(nullif(p_body->>'owning_unit',''),'DELIVERY');
  before jsonb;
BEGIN
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO item FROM public.warehouse_items
   WHERE id=nullif(p_body->>'item_id','')::uuid;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT item.is_spare THEN
    PERFORM public.wf_err('validation_failed',jsonb_build_object('errors',
      public.reg_err_item('/item_id','not_spare','The warehouse item is not marked as a spare part.')));
  END IF;
  IF qty IS NULL OR qty <= 0 OR reserved < 0 OR reserved > qty THEN
    PERFORM public.wf_err('validation_failed',jsonb_build_object('errors',
      public.reg_err_item('/allocated_qty','invalid','Allocated quantity must be positive and cover the reservation.')));
  END IF;
  IF discipline NOT IN ('CW','TE','POWER','FIBER','FULL_SITE')
     OR unit NOT IN ('DELIVERY','OM') THEN
    PERFORM public.wf_err('validation_failed',jsonb_build_object('errors',
      public.reg_err_item('/discipline','invalid','Unknown discipline or owning unit.')));
  END IF;
  IF (cfg->>'require_contract')::boolean AND contract IS NULL THEN
    PERFORM public.wf_err('validation_failed',jsonb_build_object('errors',
      public.reg_err_item('/contract_id','required','A contract is required for a spare allocation.')));
  END IF;
  IF (cfg->>'require_site')::boolean AND site IS NULL THEN
    PERFORM public.wf_err('validation_failed',jsonb_build_object('errors',
      public.reg_err_item('/site_id','required','A site is required for a spare allocation.')));
  END IF;
  IF contract IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.pmo_contracts WHERE id=contract) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF site IS NOT NULL THEN
    SELECT * INTO site_row FROM public.sites WHERE id=site;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF project IS NOT NULL AND site_row.project_id IS DISTINCT FROM project THEN
      PERFORM public.wf_err('validation_failed',jsonb_build_object('errors',
        public.reg_err_item('/project_id','mismatch','The site belongs to another project.')));
    END IF;
    project := coalesce(project,site_row.project_id);
  END IF;
  IF NOT public.om_spare_actor_can(site_row.region_id,project,'edit') THEN
    PERFORM public.wf_err('action_forbidden',
      jsonb_build_object('detail','You may not allocate spare parts in this scope.'));
  END IF;

  IF alloc_id IS NULL THEN
    INSERT INTO public.warehouse_spare_allocations
      (item_id,contract_id,site_id,region_id,project_id,discipline,owning_unit,
       allocated_qty,reserved_qty,created_by)
    VALUES (item.id,contract,site,site_row.region_id,project,discipline,unit,
            qty,reserved,public.app_actor())
    RETURNING * INTO a;
  ELSE
    SELECT * INTO a FROM public.warehouse_spare_allocations
     WHERE id=alloc_id AND status='active' FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF a.item_id <> item.id THEN
      PERFORM public.wf_err('validation_failed',jsonb_build_object('errors',
        public.reg_err_item('/item_id','immutable','The spare item of an allocation cannot change.')));
    END IF;
    IF p_version IS NOT NULL AND p_version <> a.version THEN
      PERFORM public.wf_err('precondition_failed');
    END IF;
    IF qty + a.returned_qty < a.consumed_qty + a.damaged_qty + a.transferred_qty + reserved THEN
      PERFORM public.wf_err('validation_failed',jsonb_build_object('errors',
        public.reg_err_item('/allocated_qty','below_used','Allocated quantity is below consumed, damaged and reserved quantity.')));
    END IF;
    before := public.om_spare_allocation_json(a);
    UPDATE public.warehouse_spare_allocations SET
      contract_id=contract,site_id=site,region_id=site_row.region_id,
      project_id=project,discipline=discipline,owning_unit=unit,
      allocated_qty=qty,reserved_qty=reserved,version=version+1,updated_at=now()
     WHERE id=a.id RETURNING * INTO a;
  END IF;
  PERFORM public.log_audit_write(
    CASE WHEN alloc_id IS NULL THEN 'om_spare_allocation_created'
         ELSE 'om_spare_allocation_updated' END,
    'warehouse_spare_allocation',a.id::text,before,
    public.om_spare_allocation_json(a),btrim(p_reason));
  PERFORM public.om_spare_emit('spare_allocation_saved',
    jsonb_build_object('event_name','om.spare_allocation_saved','record_id',a.id::text,
      'allocation_id',a.id,'item_id',a.item_id,'contract_id',a.contract_id,
      'site_id',a.site_id,'project_id',a.project_id,'owning_unit',a.owning_unit,
      'allocated_qty',a.allocated_qty,'version',a.version),
    'om-spare:allocation:'||a.id::text||':'||a.version::text);
  RETURN public.om_spare_allocation_json(a);
END $$;

CREATE OR REPLACE FUNCTION public.om_spare_allocation_consume(
  p_id uuid, p_qty numeric, p_work_order_ref text, p_reason text,
  p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a public.warehouse_spare_allocations%ROWTYPE; before jsonb; low boolean;
BEGIN
  PERFORM public.om_spare_require_enabled();
  PERFORM public.calc_require_reason(p_reason);
  IF p_qty IS NULL OR p_qty <= 0 OR char_length(btrim(coalesce(p_work_order_ref,''))) < 1 THEN
    PERFORM public.wf_err('validation_failed',jsonb_build_object('errors',
      public.reg_err_item('/qty','invalid','A positive quantity and work-order reference are required.')));
  END IF;
  SELECT * INTO a FROM public.warehouse_spare_allocations
   WHERE id=p_id AND status='active' FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_version IS NOT NULL AND p_version <> a.version THEN
    PERFORM public.wf_err('precondition_failed');
  END IF;
  IF NOT public.om_spare_actor_can(a.region_id,a.project_id,'edit') THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  IF p_qty > a.allocated_qty + a.returned_qty - a.consumed_qty - a.damaged_qty - a.transferred_qty THEN
    PERFORM public.wf_err('validation_failed',jsonb_build_object('errors',
      public.reg_err_item('/qty','over_remaining','Consumption exceeds the remaining spare quantity.')));
  END IF;
  before := public.om_spare_allocation_json(a);
  UPDATE public.warehouse_spare_allocations SET
    consumed_qty=consumed_qty+p_qty,
    reserved_qty=greatest(reserved_qty-p_qty,0),
    version=version+1,updated_at=now()
   WHERE id=a.id RETURNING * INTO a;
  low := (public.om_spare_allocation_json(a)->>'low_stock')::boolean;
  PERFORM public.log_audit_write('om_spare_consumed','warehouse_spare_allocation',
    a.id::text,before,public.om_spare_allocation_json(a) ||
      jsonb_build_object('work_order_ref',btrim(p_work_order_ref)),btrim(p_reason));
  PERFORM public.om_spare_emit(
    CASE WHEN low THEN 'spare_low_stock' ELSE 'spare_consumed' END,
    jsonb_build_object('event_name',
      CASE WHEN low THEN 'om.spare_low_stock' ELSE 'om.spare_consumed' END,
      'record_id',a.id::text,'allocation_id',a.id,'item_id',a.item_id,
      'site_id',a.site_id,'project_id',a.project_id,'owning_unit',a.owning_unit,
      'qty',p_qty,'work_order_ref',btrim(p_work_order_ref),'version',a.version),
    'om-spare:consume:'||a.id::text||':'||a.version::text);
  RETURN public.om_spare_allocation_json(a);
END $$;

CREATE OR REPLACE FUNCTION public.om_spare_custody_transfer(
  p_id uuid, p_to_unit text, p_qty numeric, p_trigger text,
  p_reference text, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  a public.warehouse_spare_allocations%ROWTYPE;
  moved public.warehouse_spare_allocations%ROWTYPE;
  remaining numeric; transfer_id uuid; before jsonb;
BEGIN
  PERFORM public.om_spare_require_enabled();
  PERFORM public.calc_require_reason(p_reason);
  IF p_to_unit NOT IN ('DELIVERY','OM')
     OR p_trigger NOT IN ('PAC','HOTO','FAC','LEGACY_HOTO_BACKFILL')
     OR p_qty IS NULL OR p_qty <= 0
     OR char_length(btrim(coalesce(p_reference,''))) < 1 THEN
    PERFORM public.wf_err('validation_failed',jsonb_build_object('errors',
      public.reg_err_item('/qty','invalid','Unit, trigger, positive quantity and signed reference are required.')));
  END IF;
  SELECT * INTO a FROM public.warehouse_spare_allocations
   WHERE id=p_id AND status='active' FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_version IS NOT NULL AND p_version <> a.version THEN
    PERFORM public.wf_err('precondition_failed');
  END IF;
  IF a.owning_unit = p_to_unit THEN
    PERFORM public.wf_err('validation_failed',jsonb_build_object('errors',
      public.reg_err_item('/to_unit','same_unit','The allocation already belongs to that unit.')));
  END IF;
  IF NOT public.om_spare_actor_can(a.region_id,a.project_id,'edit') THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  remaining := a.allocated_qty + a.returned_qty - a.consumed_qty - a.damaged_qty - a.transferred_qty;
  IF p_qty > remaining - a.reserved_qty THEN
    PERFORM public.wf_err('validation_failed',jsonb_build_object('errors',
      public.reg_err_item('/qty','over_available','Transfer exceeds unreserved remaining spare quantity.')));
  END IF;
  before := public.om_spare_allocation_json(a);
  UPDATE public.warehouse_spare_allocations SET
    transferred_qty=transferred_qty+p_qty,version=version+1,updated_at=now()
   WHERE id=a.id RETURNING * INTO a;
  BEGIN
    INSERT INTO public.warehouse_spare_allocations
      (item_id,contract_id,site_id,region_id,project_id,discipline,owning_unit,
       allocated_qty,created_by)
    VALUES (a.item_id,a.contract_id,a.site_id,a.region_id,a.project_id,
            a.discipline,p_to_unit,p_qty,public.app_actor())
    ON CONFLICT (item_id,coalesce(contract_id::text,''),coalesce(site_id::text,''),
                 discipline,owning_unit) WHERE status='active'
    DO UPDATE SET allocated_qty=warehouse_spare_allocations.allocated_qty+EXCLUDED.allocated_qty,
                  version=warehouse_spare_allocations.version+1,updated_at=now()
    RETURNING * INTO moved;
  END;
  INSERT INTO public.warehouse_spare_transfers
    (allocation_id,new_allocation_id,site_id,region_id,project_id,
     from_unit,to_unit,qty,trigger_type,reference,reason,actor_id)
  VALUES (a.id,moved.id,a.site_id,a.region_id,a.project_id,
          before->>'owning_unit',p_to_unit,p_qty,p_trigger,
          btrim(p_reference),btrim(p_reason),public.app_actor())
  RETURNING id INTO transfer_id;
  -- Unified custody: the same transfer is written to the one
  -- custody_transfers ledger (999721) when the allocation is site-bound;
  -- warehouse_spare_transfers stays the quantity history, never a second
  -- custody truth.
  IF a.site_id IS NOT NULL AND to_regclass('public.custody_transfers') IS NOT NULL THEN
    INSERT INTO public.custody_transfers
      (site_id, project_id, discipline, item_type, spare_ref, contract_id,
       contract_owner, operational_custody, custody_kind, custody_phase,
       verification, trigger_type, from_holder, to_holder, from_kind, to_kind,
       reason, idempotency_key, decided_by, transferred_by)
    VALUES (a.site_id, a.project_id, a.discipline, 'SPARE_PART',
            'allocation:' || a.id::text, a.contract_id,
            CASE WHEN p_trigger = 'FAC' THEN p_to_unit ELSE before ->> 'owning_unit' END,
            p_to_unit,
            CASE WHEN p_trigger = 'FAC' THEN 'CONTRACT' ELSE 'OPERATIONAL' END,
            CASE WHEN p_to_unit = 'OM' THEN 'OM' ELSE 'DELIVERY' END,
            'VERIFIED', p_trigger, before ->> 'owning_unit', p_to_unit,
            before ->> 'owning_unit', p_to_unit,
            btrim(p_reason), 'om-spare-transfer:' || transfer_id::text,
            public.app_actor(), public.app_actor())
    ON CONFLICT (idempotency_key) DO NOTHING;
  END IF;
  PERFORM public.log_audit_write('om_spare_custody_transferred',
    'warehouse_spare_allocation',moved.id::text,before,
    public.om_spare_allocation_json(moved) || jsonb_build_object(
      'transfer_id',transfer_id,'trigger_type',p_trigger,'reference',btrim(p_reference)),
    btrim(p_reason));
  PERFORM public.om_spare_emit('spare_custody_transferred',
    jsonb_build_object('event_name','om.spare_custody_transferred',
      'record_id',transfer_id::text,'transfer_id',transfer_id,
      'allocation_id',a.id,'new_allocation_id',moved.id,'item_id',a.item_id,
      'site_id',a.site_id,'project_id',a.project_id,'from_unit',before->>'owning_unit',
      'to_unit',p_to_unit,'qty',p_qty,'trigger_type',p_trigger),
    'om-spare:transfer:'||transfer_id::text);
  RETURN jsonb_build_object('transfer_id',transfer_id,
    'source',public.om_spare_allocation_json(a),
    'moved',public.om_spare_allocation_json(moved));
END $$;

-- ---------------------------------------------------------------- reconciliation
CREATE OR REPLACE FUNCTION public.om_material_reconciliation_json(
  p_filters jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.om_spare_cfg();
  site uuid := nullif(p_filters->>'site_id','')::uuid;
  contract uuid := nullif(p_filters->>'contract_id','')::uuid;
  project uuid := nullif(p_filters->>'project_id','')::uuid;
  discipline text := nullif(p_filters->>'discipline','');
  spare_only boolean := coalesce((p_filters->>'spare_only')::boolean,false);
  site_region integer; rows jsonb; totals jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE='insufficient_privilege';
  END IF;
  IF NOT (cfg->>'enabled')::boolean THEN
    RETURN jsonb_build_object('enabled',false,'rows','[]'::jsonb,'totals','{}'::jsonb);
  END IF;
  IF site IS NOT NULL THEN
    SELECT region_id, coalesce(project,project_id) INTO site_region, project
      FROM public.sites WHERE id=site;
    IF site_region IS NULL AND NOT EXISTS (SELECT 1 FROM public.sites WHERE id=site) THEN
      PERFORM public.wf_err('not_found');
    END IF;
  END IF;
  IF NOT public.om_spare_actor_can(site_region,project,'view') THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;

  WITH boq AS (
    SELECT r.data->>'warehouse_item_id' AS item_id,
      sum(CASE WHEN r.data->>'contract_qty' ~ '^-?[0-9]+(\.[0-9]+)?$'
               THEN (r.data->>'contract_qty')::numeric ELSE 0 END) AS boq_qty,
      sum(CASE WHEN nullif(r.data->>'procurement_record_id','') IS NOT NULL
                AND r.data->>'contract_qty' ~ '^-?[0-9]+(\.[0-9]+)?$'
               THEN (r.data->>'contract_qty')::numeric ELSE 0 END) AS ordered_qty
    FROM public.register_records r
    WHERE r.register_key='contract_boq' AND r.is_current AND r.state <> 'voided'
      AND nullif(r.data->>'warehouse_item_id','') IS NOT NULL
      AND (contract IS NULL OR r.data->>'contract_id'=contract::text)
      AND (site IS NULL OR r.data->>'site_id'=site::text)
      AND (discipline IS NULL OR r.data->>'discipline'=discipline)
      AND (NOT spare_only OR r.data->>'material_class'='Spare part')
    GROUP BY 1
  ), mov AS (
    SELECT l.item_id::text AS item_id,
      sum(CASE WHEN m.kind='receipt' THEN abs(l.qty) ELSE 0 END) AS received_qty,
      sum(CASE WHEN m.kind='issue' THEN abs(l.qty) ELSE 0 END) AS issued_qty,
      sum(CASE WHEN m.kind='return' THEN abs(l.qty) ELSE 0 END) AS returned_qty
    FROM public.wh_movements m
    JOIN public.wh_movement_lines l ON l.movement_id=m.id
    WHERE m.status='posted' AND m.kind IN ('receipt','issue','return')
      AND (site IS NULL OR m.site_id=site OR m.is_global)
      AND (site_region IS NULL OR m.is_global OR m.region_id=site_region)
    GROUP BY 1
  ), inst AS (
    SELECT q.item_id::text AS item_id, sum(q.installed) AS installed_qty
    FROM public.warehouse_site_qty q
    WHERE site IS NULL OR q.site_id=site
    GROUP BY 1
  ), alloc AS (
    SELECT a.item_id::text AS item_id,
      sum(a.allocated_qty) AS allocated_qty,
      sum(a.consumed_qty) AS consumed_qty,
      sum(a.damaged_qty) AS damaged_qty,
      sum(a.allocated_qty+a.returned_qty-a.consumed_qty-a.damaged_qty-a.transferred_qty) AS remaining_qty
    FROM public.warehouse_spare_allocations a
    WHERE a.status='active'
      AND (site IS NULL OR a.site_id=site)
      AND (contract IS NULL OR a.contract_id=contract)
      AND (project IS NULL OR a.project_id=project)
      AND (discipline IS NULL OR a.discipline=discipline)
    GROUP BY 1
  ), ids AS (
    SELECT item_id FROM boq UNION SELECT item_id FROM mov
    UNION SELECT item_id FROM inst UNION SELECT item_id FROM alloc
  ), calc AS (
    SELECT i.id AS item_id,i.item_code,i.name,i.name_ar,i.unit,i.is_spare,
      coalesce(b.boq_qty,0) AS boq_qty,coalesce(b.ordered_qty,0) AS ordered_qty,
      coalesce(m.received_qty,0) AS received_qty,
      coalesce(m.issued_qty,0) AS issued_qty,
      coalesce(m.returned_qty,0) AS returned_qty,
      coalesce(n.installed_qty,0) AS installed_qty,
      coalesce(a.consumed_qty,0) AS consumed_qty,
      coalesce(a.damaged_qty,0) AS damaged_qty,
      coalesce(m.received_qty,0)-coalesce(m.issued_qty,0)+coalesce(m.returned_qty,0)
        AS on_hand_qty,
      coalesce(a.allocated_qty,0) AS spare_allocated_qty,
      coalesce(a.remaining_qty,0) AS spare_remaining_qty,
      (coalesce(m.received_qty,0)-coalesce(m.issued_qty,0)+coalesce(m.returned_qty,0))
        - coalesce(n.installed_qty,0)-coalesce(a.consumed_qty,0)-coalesce(a.damaged_qty,0)
        AS variance_qty
    FROM ids JOIN public.warehouse_items i ON i.id::text=ids.item_id
    LEFT JOIN boq b ON b.item_id=ids.item_id
    LEFT JOIN mov m ON m.item_id=ids.item_id
    LEFT JOIN inst n ON n.item_id=ids.item_id
    LEFT JOIN alloc a ON a.item_id=ids.item_id
    WHERE NOT spare_only OR i.is_spare OR a.item_id IS NOT NULL
  ), flagged AS (
    SELECT c.*,
      (SELECT coalesce(jsonb_agg(f),'[]'::jsonb) FROM unnest(ARRAY[
        CASE WHEN c.boq_qty>0 AND c.received_qty>c.boq_qty THEN 'received_over_boq' END,
        CASE WHEN c.ordered_qty>0 AND c.received_qty<c.ordered_qty THEN 'received_short' END,
        CASE WHEN c.issued_qty>c.received_qty+c.returned_qty THEN 'issued_over_received' END,
        CASE WHEN c.installed_qty>c.issued_qty-c.returned_qty AND c.installed_qty>0
             THEN 'installed_over_issued' END,
        CASE WHEN c.spare_remaining_qty<0 THEN 'spare_negative' END,
        CASE WHEN c.variance_qty<>0 THEN 'variance' END
      ]) AS f WHERE f IS NOT NULL) AS flags
    FROM calc c
  )
  SELECT coalesce(jsonb_agg(to_jsonb(f) ORDER BY f.item_code),'[]'::jsonb),
         jsonb_build_object(
           'items',count(*),'flagged',count(*) FILTER (WHERE jsonb_array_length(f.flags)>0),
           'boq_qty',coalesce(sum(f.boq_qty),0),'received_qty',coalesce(sum(f.received_qty),0),
           'issued_qty',coalesce(sum(f.issued_qty),0),'returned_qty',coalesce(sum(f.returned_qty),0),
           'installed_qty',coalesce(sum(f.installed_qty),0),
           'consumed_qty',coalesce(sum(f.consumed_qty),0),
           'damaged_qty',coalesce(sum(f.damaged_qty),0),
           'on_hand_qty',coalesce(sum(f.on_hand_qty),0),
           'spare_allocated_qty',coalesce(sum(f.spare_allocated_qty),0),
           'spare_remaining_qty',coalesce(sum(f.spare_remaining_qty),0),
           'variance_qty',coalesce(sum(f.variance_qty),0))
    INTO rows, totals FROM flagged f;
  RETURN jsonb_build_object('enabled',true,'site_id',site,'contract_id',contract,
    'project_id',project,'discipline',discipline,'spare_only',spare_only,
    'rows',rows,'totals',totals);
END $$;

CREATE OR REPLACE FUNCTION public.om_material_reconciliation_finalize(
  p_filters jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  live jsonb; rec public.warehouse_material_reconciliations%ROWTYPE;
  site uuid := nullif(p_filters->>'site_id','')::uuid;
  site_region integer; line jsonb;
BEGIN
  PERFORM public.om_spare_require_enabled();
  PERFORM public.calc_require_reason(p_reason);
  live := public.om_material_reconciliation_json(p_filters);
  IF site IS NOT NULL THEN SELECT region_id INTO site_region FROM public.sites WHERE id=site; END IF;
  IF NOT public.om_spare_actor_can(site_region,
      nullif(live->>'project_id','')::uuid,'edit') THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  INSERT INTO public.warehouse_material_reconciliations
    (site_id,region_id,project_id,contract_id,discipline,spare_only,totals,
     variance_qty,reason,created_by)
  VALUES (site,site_region,nullif(live->>'project_id','')::uuid,
    nullif(p_filters->>'contract_id','')::uuid,nullif(p_filters->>'discipline',''),
    coalesce((p_filters->>'spare_only')::boolean,false),live->'totals',
    coalesce((live->'totals'->>'variance_qty')::numeric,0),
    btrim(p_reason),public.app_actor())
  RETURNING * INTO rec;
  FOR line IN SELECT * FROM jsonb_array_elements(live->'rows') LOOP
    INSERT INTO public.warehouse_material_reconciliation_lines
      (reconciliation_id,site_id,region_id,project_id,item_id,boq_qty,ordered_qty,
       received_qty,issued_qty,returned_qty,installed_qty,consumed_qty,damaged_qty,
       on_hand_qty,spare_allocated_qty,spare_remaining_qty,variance_qty,flags)
    VALUES (rec.id,site,site_region,rec.project_id,(line->>'item_id')::uuid,
      (line->>'boq_qty')::numeric,(line->>'ordered_qty')::numeric,
      (line->>'received_qty')::numeric,(line->>'issued_qty')::numeric,
      (line->>'returned_qty')::numeric,(line->>'installed_qty')::numeric,
      (line->>'consumed_qty')::numeric,(line->>'damaged_qty')::numeric,
      (line->>'on_hand_qty')::numeric,(line->>'spare_allocated_qty')::numeric,
      (line->>'spare_remaining_qty')::numeric,(line->>'variance_qty')::numeric,
      line->'flags');
  END LOOP;
  PERFORM public.log_audit_write('om_material_reconciliation_finalized',
    'warehouse_material_reconciliation',rec.id::text,NULL,
    jsonb_build_object('site_id',rec.site_id,'contract_id',rec.contract_id,
      'project_id',rec.project_id,'totals',rec.totals),btrim(p_reason));
  PERFORM public.om_spare_emit('material_reconciliation_finalized',
    jsonb_build_object('event_name','om.material_reconciliation_finalized',
      'record_id',rec.id::text,'reconciliation_id',rec.id,'site_id',rec.site_id,
      'contract_id',rec.contract_id,'project_id',rec.project_id,
      'variance_qty',rec.variance_qty),
    'om-spare:reconciliation:'||rec.id::text);
  RETURN live || jsonb_build_object('id',rec.id,'status',rec.status,
    'created_at',rec.created_at);
END $$;

-- ---------------------------------------------------------------- function grants
DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'om_spare_cfg()','om_spare_require_enabled()',
    'om_spare_actor_can(integer,uuid,text)',
    'om_spare_emit(text,jsonb,text)',
    'om_spare_allocation_json(public.warehouse_spare_allocations)',
    'om_spare_immutable()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer',f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC',f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer',f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'om_spare_parts_json()','admin_save_om_spare_parts(jsonb,text,integer)',
    'om_spare_allocations_json(jsonb)',
    'om_spare_allocation_save(jsonb,text,integer)',
    'om_spare_allocation_consume(uuid,numeric,text,text,integer)',
    'om_spare_custody_transfer(uuid,text,numeric,text,text,text,integer)',
    'om_material_reconciliation_json(jsonb)',
    'om_material_reconciliation_finalize(jsonb,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer',f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC',f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer',f);
    FOREACH r IN ARRAY ARRAY['sham_app','pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I',f,r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

-- Data-reset classification: project data, deleted with the sites part.
DO $$
DECLARE def text; t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['warehouse_spare_allocations','warehouse_spare_transfers',
                           'warehouse_material_reconciliations',
                           'warehouse_material_reconciliation_lines'] LOOP
    def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
    IF position(''''||t||'''' IN def)=0 THEN
      IF position('(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),' IN def)=0 THEN
        RAISE EXCEPTION 'data_reset_plan: the site_weather row was not found';
      END IF;
      def := replace(def,
        '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),',
        '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), ('''||t||''', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
      EXECUTE def;
    END IF;
    def := pg_get_functiondef(
      'public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
    IF position(''''||t||'''' IN def)=0 THEN
      IF position('''site_weather''' IN def)=0 THEN
        RAISE EXCEPTION 'data_reset_core: the site_weather anchor was not found';
      END IF;
      def := replace(def,'''site_weather'', ','''site_weather'', '''||t||''', ');
      EXECUTE def;
    END IF;
  END LOOP;
END $$;

INSERT INTO public.audit_log(action,entity_type,entity_id,after,reason)
SELECT 'om_spare_parts_applied','setting','om.spare_parts',
  jsonb_build_object('migration',999730,'enabled',false),
  'Migration 999730: spare parts and material reconciliation inside Warehouse; off by default.'
WHERE NOT EXISTS (
  SELECT 1 FROM public.audit_log WHERE action='om_spare_parts_applied');

-- =====================================================================
-- Folded warehouse spare-parts identity into this single 999730
-- migration: contract_allocation_qty/contract_ref on warehouse_items
-- with their CHECK, the admin_save_warehouse_item/wh_item_json
-- in-place patches, the HandoverSparePart catalogue and the
-- readiness_handover SPARE_PART fields are preserved below.
-- =====================================================================
-- 999730_spare_parts_material_reconciliation: spare parts and material reconciliation inside the
-- existing Warehouse (O&M spares). No parallel table, register or engine.
-- Mirror: db/sql/999730_spare_parts_material_reconciliation.sql (kept byte-identical).
--
-- WHAT THIS CHANGES
--   * warehouse_items gains is_spare (boolean, default false),
--     contract_allocation_qty (numeric, the quantity of this spare allocated under
--     its contract) and contract_ref (the contract the allocation belongs to).
--     CHECKs refuse a contract allocation on a non-spare item, a negative
--     allocation, and an allocation without a contract reference, so the rule
--     holds for every writer, not only the API.
--   * admin_save_warehouse_item / wh_item_json are patched in place
--     (pg_get_functiondef, 564 pattern, idempotent) so the three fields are
--     saved, audited and history-restorable like the other item fields. The
--     writer also refuses (validation_failed) an allocation patch that would
--     leave a non-spare item allocated or an allocation without a contract.
--   * Reorder stays the existing warehouse_reorder_limits (0413) and its
--     stock_below_reorder alert (0475); the spare-parts reconciliation read
--     (GET /warehouse/spare-parts/reconciliation) joins those limits instead of
--     duplicating them. Reconciliation is derived from the existing posted
--     movements and installed quantities: remaining = issued - installed -
--     returned. Nothing is stored twice.
--   * Handover: readiness_handover gains the SPARE_PART handover fields
--     (spare_part_handover list_code over the HandoverSparePart catalogue with
--     values SPARE_PART / SPARE_PART_PENDING / SPARE_PART_NA,
--     spare_part_handover_date, spare_part_receiver) in the HOTO package
--     section, so spare parts are handed over explicitly in the one handover
--     register. The list is editable in Settings > Dropdown lists.
--
-- No new table, grant, permission or setting: the columns belong to
-- warehouse_items (existing RLS/grants), the fields to the existing register
-- engine. Additive and safe to repeat. 999730 verified free on main
-- ab8e521fad8e (tree + migration-reservations registry) and not in the open
-- O&M carriers (999720/999741 titles) at authoring time. It sorts after the
-- 9997 policy sweep and 9998 definer patch in lexicographic order; it creates
-- no policy and patches only the two item functions above, preserving their
-- current bodies (including the 564 entity-lock check).

SELECT set_config('app.region_ids', '*', true);

ALTER TABLE public.warehouse_items ADD COLUMN IF NOT EXISTS is_spare boolean NOT NULL DEFAULT false;
ALTER TABLE public.warehouse_items ADD COLUMN IF NOT EXISTS contract_allocation_qty numeric(14,3);
ALTER TABLE public.warehouse_items ADD COLUMN IF NOT EXISTS contract_ref text;
COMMENT ON COLUMN public.warehouse_items.is_spare IS '999730: the item is a spare part; only spare items carry a contract allocation and appear in the spare-parts reconciliation.';
COMMENT ON COLUMN public.warehouse_items.contract_allocation_qty IS '999730: quantity of this spare part allocated under contract_ref; NULL = no contract allocation. Refused on non-spare items.';
COMMENT ON COLUMN public.warehouse_items.contract_ref IS '999730: contract reference of the spare-parts allocation; required when contract_allocation_qty is set.';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'warehouse_items_spare_allocation_check' AND conrelid = 'public.warehouse_items'::regclass) THEN
    ALTER TABLE public.warehouse_items ADD CONSTRAINT warehouse_items_spare_allocation_check
      CHECK ((contract_allocation_qty IS NULL OR contract_allocation_qty >= 0)
             AND (is_spare OR (contract_allocation_qty IS NULL AND contract_ref IS NULL))
             AND (contract_allocation_qty IS NULL OR nullif(btrim(contract_ref), '') IS NOT NULL)
             AND (contract_ref IS NULL OR char_length(contract_ref) <= 120));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS warehouse_items_spare_alloc_idx ON public.warehouse_items (item_code) WHERE is_spare AND is_active;

-- Patch the item writer and its JSON in place; each replace is guarded so a
-- repeat run changes nothing, and a missing anchor fails loudly instead of
-- silently shipping a writer that drops the spare fields.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.admin_save_warehouse_item(uuid,jsonb,text,integer)'::regprocedure);
  IF position('is_spare' IN def) = 0 THEN
    IF position('INSERT INTO public.warehouse_items (item_code, item_group, name, name_ar, unit, serialised, manufacturer, contract_qty, planned_delivery_date, progress_item_code, is_active, code_source, expiry_date)' IN def) = 0
       OR position('coalesce(p_patch ->> ''code_source'', ''internal_provisional''), (p_patch ->> ''expiry_date'')::date)' IN def) = 0
       OR position('expiry_date = CASE WHEN p_patch ? ''expiry_date'' THEN (p_patch ->> ''expiry_date'')::date ELSE expiry_date END,' IN def) = 0 THEN
      RAISE EXCEPTION '999730: admin_save_warehouse_item anchors not found; refusing to patch blind';
    END IF;
    def := replace(def,
      'INSERT INTO public.warehouse_items (item_code, item_group, name, name_ar, unit, serialised, manufacturer, contract_qty, planned_delivery_date, progress_item_code, is_active, code_source, expiry_date)',
      'INSERT INTO public.warehouse_items (item_code, item_group, name, name_ar, unit, serialised, manufacturer, contract_qty, planned_delivery_date, progress_item_code, is_active, code_source, expiry_date, is_spare, contract_allocation_qty, contract_ref)');
    def := replace(def,
      'coalesce(p_patch ->> ''code_source'', ''internal_provisional''), (p_patch ->> ''expiry_date'')::date)',
      'coalesce(p_patch ->> ''code_source'', ''internal_provisional''), (p_patch ->> ''expiry_date'')::date, coalesce((p_patch ->> ''is_spare'')::boolean, false), (p_patch ->> ''contract_allocation_qty'')::numeric, nullif(btrim(p_patch ->> ''contract_ref''), ''''))');
    def := replace(def,
      'expiry_date = CASE WHEN p_patch ? ''expiry_date'' THEN (p_patch ->> ''expiry_date'')::date ELSE expiry_date END,',
      'expiry_date = CASE WHEN p_patch ? ''expiry_date'' THEN (p_patch ->> ''expiry_date'')::date ELSE expiry_date END, is_spare = coalesce((p_patch ->> ''is_spare'')::boolean, is_spare), contract_allocation_qty = CASE WHEN p_patch ? ''contract_allocation_qty'' THEN (p_patch ->> ''contract_allocation_qty'')::numeric ELSE contract_allocation_qty END, contract_ref = CASE WHEN p_patch ? ''contract_ref'' THEN nullif(btrim(p_patch ->> ''contract_ref''), '''') ELSE contract_ref END,');
    EXECUTE def;
  END IF;

  def := pg_get_functiondef('public.wh_item_json(public.warehouse_items)'::regprocedure);
  IF position('is_spare' IN def) = 0 THEN
    IF position('''code_source'', i.code_source,' IN def) = 0 THEN
      RAISE EXCEPTION '999730: wh_item_json anchor not found; refusing to patch blind';
    END IF;
    def := replace(def, '''code_source'', i.code_source,',
      '''code_source'', i.code_source, ''is_spare'', i.is_spare, ''contract_allocation_qty'', i.contract_allocation_qty, ''contract_ref'', i.contract_ref,');
    EXECUTE def;
  END IF;
END $$;

-- SPARE_PART in the one handover register (readiness_handover, HOTO package).
INSERT INTO public.list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('HandoverSparePart', 'Spare parts handover', 'تسليم قطع الغيار', false, 'pending', false, 'SPARE_PART handover state on readiness_handover (999730; Settings > Dropdown lists).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO public.list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('HandoverSparePart', 'SPARE_PART', 'Spare parts handed over', 'سُلّمت قطع الغيار', 10),
  ('HandoverSparePart', 'SPARE_PART_PENDING', 'Spare parts handover pending', 'تسليم قطع الغيار معلّق', 20),
  ('HandoverSparePart', 'SPARE_PART_NA', 'No spare parts for this site', 'لا قطع غيار لهذا الموقع', 30)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO public.register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue)
SELECT v.register_key, v.code, v.label_en, v.label_ar, v.field_type, false, v.is_actual, false, NULL::jsonb, true, 'HOTO package',
       coalesce((SELECT max(f.sort_order) FROM public.register_fields f WHERE f.register_key = v.register_key), 0) + v.ord,
       v.list_catalogue
  FROM (VALUES
  ('readiness_handover', 'spare_part_handover', 'Spare Parts Handover (SPARE_PART)', 'تسليم قطع الغيار', 'list_code', false, 10, 'HandoverSparePart'),
  ('readiness_handover', 'spare_part_handover_date', 'Spare Parts Handover Date', 'تاريخ تسليم قطع الغيار', 'date', true, 20, NULL),
  ('readiness_handover', 'spare_part_receiver', 'Spare Parts Receiver', 'مستلم قطع الغيار', 'text', false, 30, NULL)
) v(register_key, code, label_en, label_ar, field_type, is_actual, ord, list_catalogue)
WHERE EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = v.register_key)
ON CONFLICT (register_key, code) DO NOTHING;

SELECT public.tpl_sync_all();

-- AUTO batch1c 12842 appended body (same final definitions as 12842_handover_assets)
-- appended here so a fresh install in byte order ends with them;
-- 12842 is the guarded forward path on an upgraded database.
-- 12842_handover_assets: AUTO-11 on carrier #4481 (+ AUTO-10 finalize link).
-- om_pm_templates: PM templates by asset_type with CRUD doors and a
-- section on the handover screen. handover_assets_apply(batch) runs
-- synchronously from the finalize transition (PAC/HOTO) and from the
-- manual retry door: it emits the deduped handover_assets Outbox event,
-- upserts one asset_lifecycle row per accepted item (reusing
-- asset_upsert_from_serial when that carrier landed), stamps warranty
-- end from the batch DLP, links the item back, and creates one
-- om_pm_plans row per matching template (first due PAC + interval,
-- dedupe asset+template) when om_pm_plans exists in either known shape;
-- without that table the planned rows are recorded in the result/audit
-- instead of inventing a parallel plan table. Settings
-- om.handover.create_assets / create_pm_plans ship OFF.
-- acceptance_readiness: readiness_handover.acceptance_record_id link to
-- acceptance_tests; when every current approved test of a site passes,
-- one readiness draft opens (deduped site + acceptance set).
-- AUTO-10: the finalize transition also calls warranty_ensure when
-- #4449 landed, stamping the approved as-built id, so finalize and the
-- chain converge on one warranty record.
-- Byte order runs 12842 before 999722 on a fresh install: guarded body,
-- same final doors appended to 999730.
-- Mirror: db/sql/12842_handover_assets.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

-- Settings: create_assets / create_pm_plans, OFF by default.
CREATE OR REPLACE FUNCTION public.om_handover_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'om.handover';
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'dlp_alert_days', coalesce(v -> 'dlp_alert_days', '[60,30,7]'::jsonb),
    'dlp_months', coalesce((v ->> 'dlp_months')::int, 12),
    'readiness_threshold', coalesce((v ->> 'readiness_threshold')::int, 80),
    'hypercare_days', coalesce((v ->> 'hypercare_days')::int, 30),
    'require_go_no_go', coalesce((v ->> 'require_go_no_go')::boolean, true),
    'require_dossier', coalesce((v ->> 'require_dossier')::boolean, true),
    'create_assets', coalesce((v ->> 'create_assets')::boolean, false),
    'create_pm_plans', coalesce((v ->> 'create_pm_plans')::boolean, false),
    'version', coalesce((v ->> 'version')::int, 0));
END $$;

-- Admin save replacement: same door, two more boolean keys.
CREATE OR REPLACE FUNCTION public.admin_save_om_handover(p_config jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; v int; errs jsonb := '[]'::jsonb; kk text; d jsonb; before jsonb; after jsonb;
BEGIN
  IF NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'om handover: System Admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF NOT public.app_ctx_stepup() THEN PERFORM public.wf_err('step_up_required'); END IF;
  PERFORM 1 FROM public.settings WHERE key = 'om.handover' FOR UPDATE;
  cur := public.om_handover_cfg();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_config IS NULL OR jsonb_typeof(p_config) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.')));
  END IF;
  FOR kk IN SELECT jsonb_object_keys(p_config) LOOP
    IF kk NOT IN ('enabled', 'dlp_alert_days', 'dlp_months', 'hypercare_days', 'readiness_threshold', 'require_go_no_go', 'require_dossier', 'create_assets', 'create_pm_plans') THEN
      errs := errs || public.reg_err_item('/' || kk, 'unknown_key', 'Unknown key.');
    END IF;
  END LOOP;
  IF jsonb_typeof(p_config -> 'enabled') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/enabled', 'required', 'true or false.'); END IF;
  IF jsonb_typeof(p_config -> 'require_go_no_go') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/require_go_no_go', 'required', 'true or false.'); END IF;
  IF jsonb_typeof(p_config -> 'require_dossier') IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item('/require_dossier', 'required', 'true or false.'); END IF;
  IF p_config ? 'create_assets' AND jsonb_typeof(p_config -> 'create_assets') IS DISTINCT FROM 'boolean' THEN
    errs := errs || public.reg_err_item('/create_assets', 'invalid', 'true or false.');
  END IF;
  IF p_config ? 'create_pm_plans' AND jsonb_typeof(p_config -> 'create_pm_plans') IS DISTINCT FROM 'boolean' THEN
    errs := errs || public.reg_err_item('/create_pm_plans', 'invalid', 'true or false.');
  END IF;
  IF coalesce((p_config ->> 'dlp_months')::int, -1) NOT BETWEEN 1 AND 120 THEN
    errs := errs || public.reg_err_item('/dlp_months', 'invalid', '1 to 120 months.');
  END IF;
  IF coalesce((p_config ->> 'readiness_threshold')::int, -1) NOT BETWEEN 0 AND 100 THEN
    errs := errs || public.reg_err_item('/readiness_threshold', 'invalid', '0 to 100.');
  END IF;
  IF coalesce((p_config ->> 'hypercare_days')::int, -1) NOT BETWEEN 0 AND 365 THEN
    errs := errs || public.reg_err_item('/hypercare_days', 'invalid', '0 to 365 days.');
  END IF;
  IF jsonb_typeof(p_config -> 'dlp_alert_days') IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_config -> 'dlp_alert_days') NOT BETWEEN 1 AND 10 THEN
    errs := errs || public.reg_err_item('/dlp_alert_days', 'invalid', 'A list of alert days, e.g. [60,30,7].');
  ELSE
    FOR d IN SELECT * FROM jsonb_array_elements(p_config -> 'dlp_alert_days') LOOP
      IF jsonb_typeof(d) <> 'number' OR (d #>> '{}')::int NOT BETWEEN 1 AND 365 THEN
        errs := errs || public.reg_err_item('/dlp_alert_days', 'invalid', 'Each alert day is 1 to 365.');
      END IF;
    END LOOP;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := cur;
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('om.handover', jsonb_build_object('version', v + 1, 'enabled', p_config -> 'enabled',
          'dlp_alert_days', p_config -> 'dlp_alert_days', 'dlp_months', p_config -> 'dlp_months',
          'hypercare_days', p_config -> 'hypercare_days', 'readiness_threshold', p_config -> 'readiness_threshold',
          'require_go_no_go', p_config -> 'require_go_no_go', 'require_dossier', p_config -> 'require_dossier',
          'create_assets', coalesce(p_config -> 'create_assets', 'false'::jsonb),
          'create_pm_plans', coalesce(p_config -> 'create_pm_plans', 'false'::jsonb)),
          'O&M PAC/DLP/FAC handover (999722): switch (off by default), DLP alert days, hypercare days, Go/No-Go and dossier gates. Changed only through admin_save_om_handover.',
          public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  after := public.om_handover_json();
  PERFORM public.log_audit_write('om_handover_settings_update', 'setting', 'om.handover', before, after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END $$;

-- ---------------------------------------------------------- PM templates
CREATE TABLE IF NOT EXISTS public.om_pm_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_type text NOT NULL CHECK (char_length(btrim(asset_type)) BETWEEN 1 AND 120),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 3 AND 200),
  interval_days int NOT NULL CHECK (interval_days BETWEEN 1 AND 3650),
  priority text NOT NULL DEFAULT 'P3' CHECK (priority IN ('P1', 'P2', 'P3', 'P4')),
  skills text[] NOT NULL DEFAULT '{}',
  checklist jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(checklist) = 'array'),
  active boolean NOT NULL DEFAULT true,
  version int NOT NULL DEFAULT 1 CHECK (version >= 1),
  created_by uuid, created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS om_pm_templates_type_idx
  ON public.om_pm_templates (asset_type) WHERE active;
ALTER TABLE public.om_pm_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.om_pm_templates FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                  AND tablename = 'om_pm_templates' AND policyname = 'om_pm_templates_door') THEN
    CREATE POLICY om_pm_templates_door ON public.om_pm_templates
      FOR ALL USING (public.app_actor() IS NOT NULL OR coalesce(public.app_ctx_get('job_name'), '') <> '')
      WITH CHECK (public.app_actor() IS NOT NULL OR coalesce(public.app_ctx_get('job_name'), '') <> '');
  END IF;
END $$;
REVOKE ALL ON public.om_pm_templates FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.om_pm_template_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.om_pm_templates%ROWTYPE; cfg jsonb := public.om_handover_require_enabled();
BEGIN
  IF NOT public.app_actor_is_system_admin()
     AND NOT public.app_has_permission(public.app_actor(), 'readiness', 'edit'::"PermissionAction") THEN
    RAISE EXCEPTION 'om pm templates: readiness edit required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF nullif(p ->> 'id', '') IS NOT NULL THEN
    UPDATE public.om_pm_templates SET
      asset_type = btrim(p ->> 'asset_type'), title = btrim(p ->> 'title'),
      interval_days = (p ->> 'interval_days')::int,
      priority = coalesce(nullif(p ->> 'priority', ''), 'P3'),
      skills = coalesce(ARRAY(SELECT jsonb_array_elements_text(coalesce(p -> 'skills', '[]'::jsonb))), '{}'),
      checklist = coalesce(p -> 'checklist', '[]'::jsonb),
      active = coalesce((p ->> 'active')::boolean, true),
      version = version + 1, updated_by = public.app_actor(), updated_at = now()
     WHERE id = (p ->> 'id')::uuid RETURNING * INTO r;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  ELSE
    INSERT INTO public.om_pm_templates
      (asset_type, title, interval_days, priority, skills, checklist, active, created_by, updated_by)
    VALUES (btrim(p ->> 'asset_type'), btrim(p ->> 'title'),
      (p ->> 'interval_days')::int, coalesce(nullif(p ->> 'priority', ''), 'P3'),
      coalesce(ARRAY(SELECT jsonb_array_elements_text(coalesce(p -> 'skills', '[]'::jsonb))), '{}'),
      coalesce(p -> 'checklist', '[]'::jsonb),
      coalesce((p ->> 'active')::boolean, true), public.app_actor(), public.app_actor())
    RETURNING * INTO r;
  END IF;
  RETURN to_jsonb(r) || jsonb_build_object('can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_pm_template_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(to_jsonb(t) ORDER BY t.asset_type, t.title)
      FROM public.om_pm_templates t), '[]'::jsonb), 'can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_pm_template_delete(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.om_handover_require_enabled();
BEGIN
  IF NOT public.app_actor_is_system_admin()
     AND NOT public.app_has_permission(public.app_actor(), 'readiness', 'edit'::"PermissionAction") THEN
    RAISE EXCEPTION 'om pm templates: readiness edit required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.om_pm_templates
     SET active = false, version = version + 1,
         updated_by = public.app_actor(), updated_at = now()
   WHERE id = p_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object('id', p_id, 'active', false, 'can_execute', false);
END $$;

-- ---------------------------------------------------------- handover assets
-- Dynamic PM-plan insert: om_pm_plans has two known shapes (#4463
-- name_en/active, #4538 title_en/status/asset_id). Column presence is
-- read with the relkind guard; no parallel plan table is invented.
CREATE OR REPLACE FUNCTION public.handover_pm_plan_ensure(
  p_batch public.handover_batches, p_asset uuid, p_asset_type text,
  p_template public.om_pm_templates) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cols text[]; code text; due timestamptz; sql text; vals text; n int;
BEGIN
  IF to_regclass('public.om_pm_plans') IS NULL THEN RETURN 'pm_plans_absent'; END IF;
  SELECT array_agg(c.column_name) INTO cols
    FROM information_schema.columns c
    JOIN pg_class pc ON pc.relname = c.table_name
    JOIN pg_namespace pn ON pn.oid = pc.relnamespace AND pn.nspname = c.table_schema
   WHERE c.table_schema = 'public' AND c.table_name = 'om_pm_plans'
     AND pc.relkind IN ('r', 'p');
  code := left('ho-' || substr(md5(p_asset::text || ':' || p_template.id::text), 1, 24), 60);
  due := coalesce(p_batch.pac_date, p_batch.hoto_date, public.cal_today())
         + make_interval(days => p_template.interval_days);
  EXECUTE 'SELECT count(*) FROM public.om_pm_plans WHERE code = $1' INTO n USING code;
  IF n > 0 THEN RETURN 'existing'; END IF;
  sql := 'INSERT INTO public.om_pm_plans (code'; vals := 'VALUES ($1';
  IF 'region_id' = ANY (cols) THEN sql := sql || ', region_id'; vals := vals || ', $2'; END IF;
  IF 'project_id' = ANY (cols) THEN sql := sql || ', project_id'; vals := vals || ', $3'; END IF;
  IF 'site_id' = ANY (cols) THEN sql := sql || ', site_id'; vals := vals || ', $4'; END IF;
  IF 'asset_id' = ANY (cols) THEN sql := sql || ', asset_id'; vals := vals || ', $5'; END IF;
  IF 'asset_class' = ANY (cols) THEN sql := sql || ', asset_class'; vals := vals || ', $6'; END IF;
  IF 'name_en' = ANY (cols) THEN sql := sql || ', name_en'; vals := vals || ', $7'; END IF;
  IF 'title_en' = ANY (cols) THEN sql := sql || ', title_en'; vals := vals || ', $7'; END IF;
  IF 'job_title' = ANY (cols) THEN sql := sql || ', job_title'; vals := vals || ', $7'; END IF;
  IF 'priority' = ANY (cols) THEN sql := sql || ', priority'; vals := vals || ', $8'; END IF;
  IF 'interval_days' = ANY (cols) THEN sql := sql || ', interval_days'; vals := vals || ', $9'; END IF;
  IF 'first_due_at' = ANY (cols) THEN sql := sql || ', first_due_at'; vals := vals || ', $10'; END IF;
  IF 'next_due_at' = ANY (cols) THEN
    sql := sql || ', next_due_at';
    vals := vals || CASE WHEN EXISTS (
      SELECT 1 FROM information_schema.columns c
       JOIN pg_class pc ON pc.relname = c.table_name
       JOIN pg_namespace pn ON pn.oid = pc.relnamespace AND pn.nspname = c.table_schema
      WHERE c.table_schema = 'public' AND c.table_name = 'om_pm_plans'
        AND c.column_name = 'next_due_at' AND c.data_type = 'date'
        AND pc.relkind IN ('r', 'p')) THEN ', $10::date' ELSE ', $10' END;
  END IF;
  IF 'required_skills' = ANY (cols) THEN sql := sql || ', required_skills'; vals := vals || ', $11'; END IF;
  IF 'active' = ANY (cols) THEN sql := sql || ', active'; vals := vals || ', true'; END IF;
  IF 'status' = ANY (cols) THEN sql := sql || ', status'; vals := vals || ', ''active'''; END IF;
  IF 'is_template' = ANY (cols) THEN sql := sql || ', is_template'; vals := vals || ', false'; END IF;
  IF 'created_by' = ANY (cols) THEN sql := sql || ', created_by'; vals := vals || ', $12'; END IF;
  IF 'updated_by' = ANY (cols) THEN sql := vals || ''; sql := sql || ', updated_by'; vals := vals || ', $12'; END IF;
  EXECUTE sql || ') ' || vals || ')'
    USING code, p_batch.region_id, p_batch.project_id, p_batch.site_id, p_asset,
          p_asset_type, p_template.title, p_template.priority,
          p_template.interval_days, due, p_template.skills, public.app_actor();
  RETURN 'created';
END $$;

CREATE OR REPLACE FUNCTION public.handover_assets_apply(p_batch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.om_handover_cfg();
  b public.handover_batches%ROWTYPE;
  i public.handover_batch_items%ROWTYPE;
  t public.om_pm_templates%ROWTYPE;
  asset uuid; serial uuid; code text; who uuid; subj jsonb; dedupe text;
  assets int := 0; plans int := 0; planned int := 0; skipped int := 0;
  asset_type text; plan_state text; cols text[];
BEGIN
  SELECT * INTO b FROM public.handover_batches WHERE id = p_batch;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN
    RETURN jsonb_build_object('applied', false, 'skipped', 'handover_off',
      'can_execute', false);
  END IF;
  IF b.status NOT IN ('DECIDED', 'CLOSED') OR b.trigger_type NOT IN ('PAC', 'HOTO') THEN
    RETURN jsonb_build_object('applied', false, 'skipped', 'not_finalized_pac_hoto',
      'can_execute', false);
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('handover-assets:' || b.id::text));
  dedupe := 'om_handover:handover_assets:' || b.id::text;
  subj := jsonb_build_object('batch_id', b.id, 'project_id', b.project_id,
    'site_id', b.site_id, 'trigger_type', b.trigger_type,
    'pac_date', b.pac_date, 'dlp_end', b.dlp_end,
    'occurrence_key', dedupe, 'can_execute', false);
  INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
  VALUES (dedupe, 'om_handover', 'handover_assets', subj,
          public.automation_event_subject_key(subj, dedupe))
  ON CONFLICT (dedupe_key) DO NOTHING;
  IF NOT coalesce((cfg ->> 'create_assets')::boolean, false) THEN
    RETURN jsonb_build_object('applied', false, 'skipped', 'create_assets_off',
      'event', 'handover_assets', 'can_execute', false);
  END IF;
  IF to_regclass('public.asset_lifecycle') IS NULL THEN
    RETURN jsonb_build_object('applied', false, 'skipped', 'asset_table_absent',
      'can_execute', false);
  END IF;
  SELECT array_agg(c.column_name) INTO cols
    FROM information_schema.columns c
    JOIN pg_class pc ON pc.relname = c.table_name
    JOIN pg_namespace pn ON pn.oid = pc.relnamespace AND pn.nspname = c.table_schema
   WHERE c.table_schema = 'public' AND c.table_name = 'asset_lifecycle'
     AND pc.relkind IN ('r', 'p');
  who := public.app_actor();
  IF who IS NULL THEN
    SELECT id INTO who FROM public.users ORDER BY created_at LIMIT 1;
  END IF;
  FOR i IN SELECT * FROM public.handover_batch_items
            WHERE batch_id = b.id AND decision IN ('ACCEPT', 'ACCEPT_WITH_SNAGS')
            ORDER BY created_at, id LOOP
    IF i.entity_type = 'SITE' AND i.asset_lifecycle_id IS NULL
       AND i.spare_ref IS NULL THEN
      skipped := skipped + 1; CONTINUE;
    END IF;
    asset := i.asset_lifecycle_id;
    asset_type := coalesce(nullif(i.entity_type, ''), 'ASSET');
    IF asset IS NULL AND i.spare_ref IS NOT NULL
       AND to_regclass('public.warehouse_serials') IS NOT NULL
       AND to_regprocedure('public.asset_upsert_from_serial(uuid,uuid,text,text,jsonb)') IS NOT NULL THEN
      SELECT id INTO serial FROM public.warehouse_serials
       WHERE serial_no = i.spare_ref ORDER BY created_at LIMIT 1;
      IF serial IS NOT NULL THEN
        EXECUTE 'SELECT public.asset_upsert_from_serial($1, $2, ''handover'', ''in_service'', $3)'
          INTO asset USING serial, coalesce(i.site_id, b.site_id),
            jsonb_build_object('installed_date', coalesce(b.pac_date, b.hoto_date),
              'warranty_start', coalesce(b.pac_date, b.hoto_date),
              'warranty_end', b.dlp_end, 'custody', 'om');
      END IF;
    END IF;
    IF asset IS NULL THEN
      code := left('HO-' || upper(substr(md5(b.id::text || ':' || i.id::text), 1, 24)), 64);
      INSERT INTO public.asset_lifecycle
        (code, asset_ref, site_ref, asset_kind, title_en, installed_date,
         warranty_start, warranty_end, status, created_by, updated_by)
      VALUES (code, coalesce(i.spare_ref, i.entity_ref, i.entity_id, code),
        (SELECT site_code FROM public.sites WHERE id = coalesce(i.site_id, b.site_id)),
        asset_type, coalesce(i.name, i.entity_ref, 'Handover asset'),
        coalesce(b.pac_date, b.hoto_date), coalesce(b.pac_date, b.hoto_date),
        b.dlp_end, 'in_service', who, who)
      ON CONFLICT (code) WHERE removed_at IS NULL DO UPDATE
         SET status = 'in_service', warranty_end = coalesce(EXCLUDED.warranty_end, public.asset_lifecycle.warranty_end),
             updated_at = now()
      RETURNING id INTO asset;
    ELSE
      UPDATE public.asset_lifecycle
         SET status = CASE WHEN status IN ('retired', 'disposed') THEN status ELSE 'in_service' END,
             installed_date = coalesce(installed_date, b.pac_date, b.hoto_date),
             warranty_start = coalesce(warranty_start, b.pac_date, b.hoto_date),
             warranty_end = coalesce(warranty_end, b.dlp_end),
             updated_at = now()
       WHERE id = asset;
    END IF;
    IF 'site_id' = ANY (cols) THEN
      EXECUTE 'UPDATE public.asset_lifecycle SET site_id = coalesce(site_id, $2) WHERE id = $1'
        USING asset, coalesce(i.site_id, b.site_id);
    END IF;
    IF 'project_id' = ANY (cols) THEN
      EXECUTE 'UPDATE public.asset_lifecycle SET project_id = coalesce(project_id, $2) WHERE id = $1'
        USING asset, b.project_id;
    END IF;
    IF 'custom' = ANY (cols) THEN
      EXECUTE 'UPDATE public.asset_lifecycle SET custom = coalesce(custom, ''{}''::jsonb) || $2 WHERE id = $1'
        USING asset, jsonb_build_object('handover_batch_id', b.id::text,
          'handover_item_id', i.id::text, 'source', 'handover_assets');
    END IF;
    UPDATE public.handover_batch_items
       SET asset_lifecycle_id = asset, updated_at = now() WHERE id = i.id;
    assets := assets + 1;
    IF coalesce((cfg ->> 'create_pm_plans')::boolean, false) THEN
      FOR t IN SELECT * FROM public.om_pm_templates
                WHERE active AND asset_type IN (asset_type, i.entity_type, i.item_type, '*')
                ORDER BY asset_type, title LOOP
        plan_state := public.handover_pm_plan_ensure(b, asset, asset_type, t);
        IF plan_state = 'created' THEN plans := plans + 1;
        ELSIF plan_state = 'pm_plans_absent' THEN planned := planned + 1;
        END IF;
      END LOOP;
    END IF;
  END LOOP;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('handover_assets_applied', 'handover_batch', b.id::text,
    jsonb_build_object('assets', assets, 'pm_plans', plans,
      'pm_plans_pending_table', planned, 'skipped_site_items', skipped,
      'can_execute', false),
    'AUTO-11 (12842): handover assets applied for finalized batch.');
  RETURN jsonb_build_object('applied', true, 'assets', assets,
    'pm_plans', plans, 'pm_plans_pending_table', planned,
    'skipped_site_items', skipped, 'event', 'handover_assets',
    'can_execute', false);
END $$;

-- Finalize transition: assets + AUTO-10 warranty link, same transaction.
CREATE OR REPLACE FUNCTION public.handover_assets_finalize_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE as_built uuid; cfg jsonb := public.om_handover_cfg();
BEGIN
  IF OLD.status = 'OPEN' AND NEW.status IN ('DECIDED', 'CLOSED')
     AND NEW.trigger_type IN ('PAC', 'HOTO') THEN
    IF to_regprocedure('public.warranty_ensure(jsonb)') IS NOT NULL
       AND NEW.trigger_type = 'PAC' THEN
      SELECT r.entity_id INTO as_built FROM public.register_records r
       WHERE r.register_key = 'as_built' AND r.site_id = NEW.site_id
         AND r.is_current AND r.state = 'approved'
       ORDER BY r.approved_at DESC NULLS LAST, r.created_at LIMIT 1;
      EXECUTE 'SELECT public.warranty_ensure($1)' USING jsonb_build_object(
        'site_id', NEW.site_id, 'region_id', NEW.region_id,
        'warranty_kind', 'SiteDlp', 'handover_batch_id', NEW.id::text,
        'as_built_record_id', as_built::text,
        'readiness_record_id', NEW.readiness_record_id::text,
        'start_basis', 'PAC', 'start_date', NEW.pac_date::text,
        'months', NEW.dlp_months, 'end_date', NEW.dlp_end::text,
        'claim_status', 'None', 'state', 'approved',
        'source', 'handover_finalize');
      UPDATE public.handover_batch_items i SET dlp_entity_id = r.entity_id,
             updated_at = now()
        FROM public.register_records r
       WHERE i.batch_id = NEW.id AND i.decision IN ('ACCEPT', 'ACCEPT_WITH_SNAGS')
         AND r.register_key = 'warranty_dlp' AND r.is_current
         AND r.data ->> 'handover_batch_id' = NEW.id::text;
    END IF;
    IF coalesce((cfg ->> 'create_assets')::boolean, false) THEN
      PERFORM public.handover_assets_apply(NEW.id);
    END IF;
  END IF;
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger
                  WHERE tgname = 'handover_assets_finalize_trg' AND NOT tgisinternal) THEN
    CREATE TRIGGER handover_assets_finalize_trg
      AFTER UPDATE OF status ON public.handover_batches
      FOR EACH ROW EXECUTE FUNCTION public.handover_assets_finalize_trg();
  END IF;
END $$;

-- ---------------------------------------------- acceptance -> readiness
DO $$ DECLARE sec text; ord int;
BEGIN
  IF EXISTS (SELECT 1 FROM public.register_definitions WHERE register_key = 'readiness_handover')
     AND EXISTS (SELECT 1 FROM public.register_definitions WHERE register_key = 'acceptance_tests')
     AND NOT EXISTS (SELECT 1 FROM public.register_fields
                      WHERE register_key = 'readiness_handover' AND code = 'acceptance_record_id') THEN
    SELECT section, coalesce(max(sort_order), 0) + 5 INTO sec, ord
      FROM public.register_fields WHERE register_key = 'readiness_handover'
     GROUP BY section ORDER BY max(sort_order) DESC LIMIT 1;
    INSERT INTO public.register_fields
      (register_key, code, label_en, label_ar, field_type, required, is_actual,
       derived, options, in_list, section, sort_order, list_catalogue)
    VALUES ('readiness_handover', 'acceptance_record_id', 'Acceptance test',
      'اختبار القبول', 'text', false, false, false, NULL, true,
      coalesce(sec, 'Links'), coalesce(ord, 900), NULL)
    ON CONFLICT DO NOTHING;
  END IF;
END $$;
DO $$ BEGIN
  IF to_regclass('public.register_links') IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.register_fields
                  WHERE register_key = 'readiness_handover' AND code = 'acceptance_record_id') THEN
    INSERT INTO public.register_links
      (register_key, field_code, target_register, target_record_type, same_site,
       label_fields, enforce, sort_order)
    VALUES ('readiness_handover', 'acceptance_record_id', 'acceptance_tests',
      NULL, true, ARRAY['test_no']::text[], false, 1313)
    ON CONFLICT DO NOTHING;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.acceptance_readiness_apply(p_site uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.om_handover_cfg();
  total int; passed int; failed int; ids text; latest uuid; region int;
  d public.register_definitions%ROWTYPE; eid uuid; rid uuid; who uuid; marker text;
BEGIN
  IF p_site IS NULL OR NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN
    RETURN jsonb_build_object('opened', false, 'skipped', 'handover_off_or_no_site',
      'can_execute', false);
  END IF;
  SELECT count(*), count(*) FILTER (WHERE lower(coalesce(data ->> 'result', '')) = 'pass'),
         count(*) FILTER (WHERE lower(coalesce(data ->> 'result', '')) IN ('fail', 'retest')),
         string_agg(entity_id::text, ',' ORDER BY entity_id::text)
    INTO total, passed, failed, ids
    FROM public.register_records
   WHERE register_key = 'acceptance_tests' AND site_id = p_site
     AND is_current AND state = 'approved';
  IF total = 0 OR passed <> total OR failed > 0 THEN
    RETURN jsonb_build_object('opened', false, 'tests', total, 'passed', passed,
      'can_execute', false);
  END IF;
  marker := 'acceptance:' || p_site::text || ':' || md5(ids);
  SELECT entity_id INTO eid FROM public.register_records
   WHERE register_key = 'readiness_handover' AND state <> 'voided'
     AND custom -> 'acceptance_readiness' ->> 'dedupe' = marker
   ORDER BY version_no DESC LIMIT 1;
  IF eid IS NOT NULL THEN
    RETURN jsonb_build_object('opened', false, 'existing', eid, 'can_execute', false);
  END IF;
  SELECT entity_id, region_id INTO latest, region FROM public.register_records
   WHERE register_key = 'acceptance_tests' AND site_id = p_site
     AND is_current AND state = 'approved'
   ORDER BY approved_at DESC NULLS LAST, created_at DESC LIMIT 1;
  SELECT * INTO d FROM public.register_definitions
   WHERE register_key = 'readiness_handover' AND is_active AND enabled;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('opened', false, 'skipped', 'register_unavailable',
      'can_execute', false);
  END IF;
  who := public.app_actor();
  IF who IS NULL AND to_regprocedure('public.system_user_id()') IS NOT NULL THEN
    EXECUTE 'SELECT public.system_user_id()' INTO who;
  END IF;
  eid := gen_random_uuid();
  INSERT INTO public.register_records
    (entity_id, register_key, site_id, region_id, is_global, is_current, state,
     levels_required, data, custom, created_by, level_opened_at, source)
  VALUES (eid, 'readiness_handover', p_site, region, false, false, 'entry',
     d.approval_levels,
     jsonb_build_object('acceptance_record_id', latest::text,
       'remark', 'Opened when all approved acceptance tests passed (AUTO-11).'),
     jsonb_build_object('acceptance_readiness', jsonb_build_object(
       'dedupe', marker, 'acceptance_entity_ids', ids, 'generated_at', now())),
     who, now(), 'automation')
  RETURNING id INTO rid;
  IF to_regprocedure('public.reg_step(uuid,integer,text,uuid,text,text,text,boolean,boolean)') IS NOT NULL THEN
    EXECUTE 'SELECT public.reg_step($1, 1, ''create'', $2, NULL, NULL, ''entry'', false, false)'
      USING rid, who;
  END IF;
  RETURN jsonb_build_object('opened', true, 'readiness_entity_id', eid,
    'tests', total, 'can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.acceptance_readiness_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.register_key = 'acceptance_tests' AND NEW.state = 'approved'
     AND (TG_OP = 'INSERT' OR OLD.state IS DISTINCT FROM 'approved'
          OR OLD.data ->> 'result' IS DISTINCT FROM NEW.data ->> 'result') THEN
    PERFORM public.acceptance_readiness_apply(NEW.site_id);
  END IF;
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF to_regclass('public.register_records') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_trigger
                      WHERE tgname = 'acceptance_readiness_trg' AND NOT tgisinternal) THEN
    CREATE TRIGGER acceptance_readiness_trg
      AFTER INSERT OR UPDATE OF state, data ON public.register_records
      FOR EACH ROW EXECUTE FUNCTION public.acceptance_readiness_trg();
  END IF;
END $$;

DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['om_handover_cfg()',
      'admin_save_om_handover(jsonb,text,integer)',
      'om_pm_template_save(jsonb)', 'om_pm_template_list()',
      'om_pm_template_delete(uuid)', 'handover_assets_apply(uuid)',
      'acceptance_readiness_apply(uuid)'] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY['handover_pm_plan_ensure(public.handover_batches,uuid,text,public.om_pm_templates)',
      'handover_assets_finalize_trg()', 'acceptance_readiness_trg()'] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON public.om_pm_templates TO sham_definer';
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                    AND tablename = 'om_pm_templates'
                    AND policyname = 'om_pm_templates_door_sham') THEN
      EXECUTE 'CREATE POLICY om_pm_templates_door_sham ON public.om_pm_templates FOR ALL TO sham_definer USING (true) WITH CHECK (true)';
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE ON public.om_pm_templates TO sham_app';
  END IF;
END $$;

-- T2 12892 appended body (same final definitions as 12892_handover_assets_tail;
-- 12892 is the guarded forward path on an upgraded database).
-- 12892_handover_assets_tail: AUTO-11/REL-11/12/23 tail closure on carrier #4481.
-- Byte order runs 12892 before the O&M carriers on a fresh install: the
-- whole body is one guarded EXECUTE, a no-op until the carrier tables
-- exist (the carrier source migration carries the same final doors
-- appended). Mirror: db/sql/12892_handover_assets_tail.sql (byte-identical).
DO $t12892$ BEGIN
  IF to_regclass('public.handover_batches') IS NULL OR to_regclass('public.handover_batch_items') IS NULL OR to_regclass('public.settings') IS NULL THEN RETURN; END IF;
  EXECUTE $t12892body$
SELECT set_config('app.region_ids', '*', true);

-- AUTO-11 asset_type from the item type; acceptance draft current.
CREATE OR REPLACE FUNCTION public.handover_assets_apply(p_batch uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.om_handover_cfg();
  b public.handover_batches%ROWTYPE;
  i public.handover_batch_items%ROWTYPE;
  t public.om_pm_templates%ROWTYPE;
  asset uuid; serial uuid; code text; who uuid; subj jsonb; dedupe text;
  assets int := 0; plans int := 0; planned int := 0; skipped int := 0;
  asset_type text; plan_state text; cols text[];
BEGIN
  SELECT * INTO b FROM public.handover_batches WHERE id = p_batch;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN
    RETURN jsonb_build_object('applied', false, 'skipped', 'handover_off',
      'can_execute', false);
  END IF;
  IF b.status NOT IN ('DECIDED', 'CLOSED') OR b.trigger_type NOT IN ('PAC', 'HOTO') THEN
    RETURN jsonb_build_object('applied', false, 'skipped', 'not_finalized_pac_hoto',
      'can_execute', false);
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('handover-assets:' || b.id::text));
  dedupe := 'om_handover:handover_assets:' || b.id::text;
  subj := jsonb_build_object('batch_id', b.id, 'project_id', b.project_id,
    'site_id', b.site_id, 'trigger_type', b.trigger_type,
    'pac_date', b.pac_date, 'dlp_end', b.dlp_end,
    'occurrence_key', dedupe, 'can_execute', false);
  INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
  VALUES (dedupe, 'om_handover', 'handover_assets', subj,
          public.automation_event_subject_key(subj, dedupe))
  ON CONFLICT (dedupe_key) DO NOTHING;
  IF NOT coalesce((cfg ->> 'create_assets')::boolean, false) THEN
    RETURN jsonb_build_object('applied', false, 'skipped', 'create_assets_off',
      'event', 'handover_assets', 'can_execute', false);
  END IF;
  IF to_regclass('public.asset_lifecycle') IS NULL THEN
    RETURN jsonb_build_object('applied', false, 'skipped', 'asset_table_absent',
      'can_execute', false);
  END IF;
  SELECT array_agg(c.column_name) INTO cols
    FROM information_schema.columns c
    JOIN pg_class pc ON pc.relname = c.table_name
    JOIN pg_namespace pn ON pn.oid = pc.relnamespace AND pn.nspname = c.table_schema
   WHERE c.table_schema = 'public' AND c.table_name = 'asset_lifecycle'
     AND pc.relkind IN ('r', 'p');
  who := public.app_actor();
  IF who IS NULL THEN
    SELECT id INTO who FROM public.users ORDER BY created_at LIMIT 1;
  END IF;
  FOR i IN SELECT * FROM public.handover_batch_items
            WHERE batch_id = b.id AND decision IN ('ACCEPT', 'ACCEPT_WITH_SNAGS')
            ORDER BY created_at, id LOOP
    IF i.entity_type = 'SITE' AND i.asset_lifecycle_id IS NULL
       AND i.spare_ref IS NULL THEN
      skipped := skipped + 1; CONTINUE;
    END IF;
    asset := i.asset_lifecycle_id;
    -- AUTO-11: the asset type is the item's own type (item_type, e.g.
    -- the equipment class), not the generic entity category; templates
    -- match on it first, then the category, then '*'.
    asset_type := coalesce(nullif(btrim(i.item_type), ''),
                           nullif(i.entity_type, ''), 'ASSET');
    IF asset IS NULL AND i.spare_ref IS NOT NULL
       AND to_regclass('public.warehouse_serials') IS NOT NULL
       AND to_regprocedure('public.asset_upsert_from_serial(uuid,uuid,text,text,jsonb)') IS NOT NULL THEN
      SELECT id INTO serial FROM public.warehouse_serials
       WHERE serial_no = i.spare_ref ORDER BY created_at LIMIT 1;
      IF serial IS NOT NULL THEN
        EXECUTE 'SELECT public.asset_upsert_from_serial($1, $2, ''handover'', ''in_service'', $3)'
          INTO asset USING serial, coalesce(i.site_id, b.site_id),
            jsonb_build_object('installed_date', coalesce(b.pac_date, b.hoto_date),
              'warranty_start', coalesce(b.pac_date, b.hoto_date),
              'warranty_end', b.dlp_end, 'custody', 'om');
      END IF;
    END IF;
    IF asset IS NULL THEN
      code := left('HO-' || upper(substr(md5(b.id::text || ':' || i.id::text), 1, 24)), 64);
      INSERT INTO public.asset_lifecycle
        (code, asset_ref, site_ref, asset_kind, title_en, installed_date,
         warranty_start, warranty_end, status, created_by, updated_by)
      VALUES (code, coalesce(i.spare_ref, i.entity_ref, i.entity_id, code),
        (SELECT site_code FROM public.sites WHERE id = coalesce(i.site_id, b.site_id)),
        asset_type, coalesce(i.name, i.entity_ref, 'Handover asset'),
        coalesce(b.pac_date, b.hoto_date), coalesce(b.pac_date, b.hoto_date),
        b.dlp_end, 'in_service', who, who)
      ON CONFLICT (code) WHERE removed_at IS NULL DO UPDATE
         SET status = 'in_service', warranty_end = coalesce(EXCLUDED.warranty_end, public.asset_lifecycle.warranty_end),
             updated_at = now()
      RETURNING id INTO asset;
    ELSE
      UPDATE public.asset_lifecycle
         SET status = CASE WHEN status IN ('retired', 'disposed') THEN status ELSE 'in_service' END,
             installed_date = coalesce(installed_date, b.pac_date, b.hoto_date),
             warranty_start = coalesce(warranty_start, b.pac_date, b.hoto_date),
             warranty_end = coalesce(warranty_end, b.dlp_end),
             updated_at = now()
       WHERE id = asset;
    END IF;
    IF 'site_id' = ANY (cols) THEN
      EXECUTE 'UPDATE public.asset_lifecycle SET site_id = coalesce(site_id, $2) WHERE id = $1'
        USING asset, coalesce(i.site_id, b.site_id);
    END IF;
    IF 'project_id' = ANY (cols) THEN
      EXECUTE 'UPDATE public.asset_lifecycle SET project_id = coalesce(project_id, $2) WHERE id = $1'
        USING asset, b.project_id;
    END IF;
    IF 'custom' = ANY (cols) THEN
      EXECUTE 'UPDATE public.asset_lifecycle SET custom = coalesce(custom, ''{}''::jsonb) || $2 WHERE id = $1'
        USING asset, jsonb_build_object('handover_batch_id', b.id::text,
          'handover_item_id', i.id::text, 'source', 'handover_assets');
    END IF;
    UPDATE public.handover_batch_items
       SET asset_lifecycle_id = asset, updated_at = now() WHERE id = i.id;
    assets := assets + 1;
    IF coalesce((cfg ->> 'create_pm_plans')::boolean, false) THEN
      FOR t IN SELECT * FROM public.om_pm_templates
                WHERE active AND asset_type IN (asset_type, i.item_type, i.entity_type, '*')
                ORDER BY asset_type, title LOOP
        plan_state := public.handover_pm_plan_ensure(b, asset, asset_type, t);
        IF plan_state = 'created' THEN plans := plans + 1;
        ELSIF plan_state = 'pm_plans_absent' THEN planned := planned + 1;
        END IF;
      END LOOP;
    END IF;
  END LOOP;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('handover_assets_applied', 'handover_batch', b.id::text,
    jsonb_build_object('assets', assets, 'pm_plans', plans,
      'pm_plans_pending_table', planned, 'skipped_site_items', skipped,
      'can_execute', false),
    'AUTO-11 (12842): handover assets applied for finalized batch.');
  RETURN jsonb_build_object('applied', true, 'assets', assets,
    'pm_plans', plans, 'pm_plans_pending_table', planned,
    'skipped_site_items', skipped, 'event', 'handover_assets',
    'can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.acceptance_readiness_apply(p_site uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.om_handover_cfg();
  total int; passed int; failed int; ids text; latest uuid; region int;
  d public.register_definitions%ROWTYPE; eid uuid; rid uuid; who uuid; marker text;
BEGIN
  IF p_site IS NULL OR NOT coalesce((cfg ->> 'enabled')::boolean, false) THEN
    RETURN jsonb_build_object('opened', false, 'skipped', 'handover_off_or_no_site',
      'can_execute', false);
  END IF;
  SELECT count(*), count(*) FILTER (WHERE lower(coalesce(data ->> 'result', '')) = 'pass'),
         count(*) FILTER (WHERE lower(coalesce(data ->> 'result', '')) IN ('fail', 'retest')),
         string_agg(entity_id::text, ',' ORDER BY entity_id::text)
    INTO total, passed, failed, ids
    FROM public.register_records
   WHERE register_key = 'acceptance_tests' AND site_id = p_site
     AND is_current AND state = 'approved';
  IF total = 0 OR passed <> total OR failed > 0 THEN
    RETURN jsonb_build_object('opened', false, 'tests', total, 'passed', passed,
      'can_execute', false);
  END IF;
  marker := 'acceptance:' || p_site::text || ':' || md5(ids);
  SELECT entity_id INTO eid FROM public.register_records
   WHERE register_key = 'readiness_handover' AND state <> 'voided'
     AND custom -> 'acceptance_readiness' ->> 'dedupe' = marker
   ORDER BY version_no DESC LIMIT 1;
  IF eid IS NOT NULL THEN
    RETURN jsonb_build_object('opened', false, 'existing', eid, 'can_execute', false);
  END IF;
  SELECT entity_id, region_id INTO latest, region FROM public.register_records
   WHERE register_key = 'acceptance_tests' AND site_id = p_site
     AND is_current AND state = 'approved'
   ORDER BY approved_at DESC NULLS LAST, created_at DESC LIMIT 1;
  SELECT * INTO d FROM public.register_definitions
   WHERE register_key = 'readiness_handover' AND is_active AND enabled;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('opened', false, 'skipped', 'register_unavailable',
      'can_execute', false);
  END IF;
  who := public.app_actor();
  IF who IS NULL AND to_regprocedure('public.system_user_id()') IS NOT NULL THEN
    EXECUTE 'SELECT public.system_user_id()' INTO who;
  END IF;
  eid := gen_random_uuid();
  INSERT INTO public.register_records
    (entity_id, register_key, site_id, region_id, is_global, is_current, state,
     levels_required, data, custom, created_by, level_opened_at, source)
  -- AUTO-11: a new entity's first version is current by construction;
  -- it must not depend on a workflow backstop promoting it later.
  VALUES (eid, 'readiness_handover', p_site, region, false, true, 'entry',
     d.approval_levels,
     jsonb_build_object('acceptance_record_id', latest::text,
       'remark', 'Opened when all approved acceptance tests passed (AUTO-11).'),
     jsonb_build_object('acceptance_readiness', jsonb_build_object(
       'dedupe', marker, 'acceptance_entity_ids', ids, 'generated_at', now())),
     who, now(), 'automation')
  RETURNING id INTO rid;
  IF to_regprocedure('public.reg_step(uuid,integer,text,uuid,text,text,text,boolean,boolean)') IS NOT NULL THEN
    EXECUTE 'SELECT public.reg_step($1, 1, ''create'', $2, NULL, NULL, ''entry'', false, false)'
      USING rid, who;
  END IF;
  RETURN jsonb_build_object('opened', true, 'readiness_entity_id', eid,
    'tests', total, 'can_execute', false);
END $$;

-- REL-11/12: this carrier's keys keep their O&M tab screens in either
-- merge order; om.sla_policies is the one SLA source, om.handover the
-- one DLP/hypercare source.
DO $$ BEGIN
  IF to_regclass('public.settings_registry') IS NULL THEN RETURN; END IF;
  UPDATE public.settings_registry r
     SET screen = '/admin/settings/om/' || m.section, group_name = 'om',
         editor = coalesce(r.editor, '{}'::jsonb)
           || jsonb_build_object('control', 'om', 'section', 'om/' || m.section),
         updated_at = now()
    FROM (VALUES
      ('om.handover','handover-dlp'), ('om.readiness','operations-sla'),
      ('om.sla_policies','operations-sla')
    ) AS m(key, section)
   WHERE r.key = m.key;
END $$;

DO $$ DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['handover_assets_apply(uuid)',
      'acceptance_readiness_apply(uuid)'] LOOP
    IF to_regprocedure('public.' || f) IS NULL THEN CONTINUE; END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;

$t12892body$;
END $t12892$;
