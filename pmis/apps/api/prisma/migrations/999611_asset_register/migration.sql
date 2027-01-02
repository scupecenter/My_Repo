-- 999611_asset_register: the usable asset register (REL-14), automatic asset
-- creation from receipt / issue / as-built / handover (REL-15), preventive
-- maintenance tied to assets (REL-16) and decommission / disposal / refresh
-- (REL-24). Mirror: db/sql/999611_asset_register.sql (byte-identical).
--
-- asset_lifecycle (10948) stays the one source of truth for an asset: this
-- migration widens that table (item, serial, site, project, parent, maker,
-- model, firmware, cost, contract, contractor, useful life, salvage,
-- commissioned / retired dates, disposal method, quantity, custody, class,
-- criticality, custom) and backfills site_id from the free-text site_ref,
-- which stays import text only. No parallel asset table is created.
-- warehouse_serials stays the serial ledger; asset_upsert_from_serial is the
-- one bridge from a serial to its asset and is idempotent by serial, so
-- replaying receipt / issue / as-built / handover events never duplicates.
-- The hooks are new triggers on register_records (named zzz_* so they run
-- after the warehouse posting trigger z_wh_on_state); no existing function
-- body is read or rewritten here.
-- om_pm_plans is created only when absent (the O&M carrier owns it when it
-- lands first) and is widened in place with asset_id / asset_class template
-- rows, calendar and meter triggers; om_tickets gains asset_id when present.
-- Settings assets.register / assets.auto_create / assets.pm /
-- assets.decommission all ship OFF; while off the doors answer not_found and
-- the automatic hooks write nothing. Reads need the assets view grant and
-- are filtered to the caller's regions and project memberships in SQL;
-- writes need the matching assets grant, a reason, and are audited.
-- New tables are RLS-closed (ENABLE + FORCE); the application role reaches
-- them only through the SECURITY DEFINER doors below (owner sham_definer
-- when that role exists).

SELECT set_config('app.region_ids', '*', true);

-- ---------------------------------------------------------------------------
-- 1. REL-14: widen asset_lifecycle into the full asset register.
-- ---------------------------------------------------------------------------
ALTER TABLE public.asset_lifecycle
  ADD COLUMN IF NOT EXISTS site_id uuid REFERENCES public.sites(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS project_id uuid,
  ADD COLUMN IF NOT EXISTS parent_asset_id uuid REFERENCES public.asset_lifecycle(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS item_id uuid REFERENCES public.warehouse_items(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS warehouse_serial_id uuid REFERENCES public.warehouse_serials(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS serial_no text,
  ADD COLUMN IF NOT EXISTS asset_class text,
  ADD COLUMN IF NOT EXISTS criticality text CHECK (criticality IS NULL OR criticality IN ('low','medium','high','critical')),
  ADD COLUMN IF NOT EXISTS manufacturer text,
  ADD COLUMN IF NOT EXISTS model text,
  ADD COLUMN IF NOT EXISTS firmware text,
  ADD COLUMN IF NOT EXISTS purchase_cost numeric(18,2) CHECK (purchase_cost IS NULL OR purchase_cost >= 0),
  ADD COLUMN IF NOT EXISTS currency text CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  ADD COLUMN IF NOT EXISTS cost_source_ref text,
  ADD COLUMN IF NOT EXISTS contract_record_id uuid,
  ADD COLUMN IF NOT EXISTS contractor_record_id uuid,
  ADD COLUMN IF NOT EXISTS useful_life_months integer CHECK (useful_life_months IS NULL OR useful_life_months > 0),
  ADD COLUMN IF NOT EXISTS salvage_value numeric(18,2) CHECK (salvage_value IS NULL OR salvage_value >= 0),
  ADD COLUMN IF NOT EXISTS commissioned_at date,
  ADD COLUMN IF NOT EXISTS retired_at date,
  ADD COLUMN IF NOT EXISTS disposal_method text,
  ADD COLUMN IF NOT EXISTS quantity numeric(14,3) NOT NULL DEFAULT 1 CHECK (quantity > 0),
  ADD COLUMN IF NOT EXISTS custody text CHECK (custody IS NULL OR custody IN ('warehouse','project','om','contractor')),
  ADD COLUMN IF NOT EXISTS custom jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(custom) = 'object');

-- project_id is the Site Hub project of the asset's site (same row, same
-- project_id); the FK is added only when the projects table already exists
-- in this install (lexicographic order runs 999611 before 9643 on a fresh
-- install, where the column simply stays a plain uuid the doors fill).
DO $$ BEGIN
  IF to_regclass('public.projects') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'asset_lifecycle_project_fk') THEN
    ALTER TABLE public.asset_lifecycle
      ADD CONSTRAINT asset_lifecycle_project_fk FOREIGN KEY (project_id)
      REFERENCES public.projects(id) ON DELETE SET NULL;
  END IF;
END $$;

-- 'stored' joins the state machine (warehouse custody before issue / after
-- return); every 10948 status keeps its meaning.
DO $$ DECLARE c text; BEGIN
  SELECT conname INTO c FROM pg_constraint
   WHERE conrelid = 'public.asset_lifecycle'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%status%planned%';
  IF c IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.asset_lifecycle DROP CONSTRAINT %I', c);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'asset_lifecycle_status_check') THEN
    ALTER TABLE public.asset_lifecycle ADD CONSTRAINT asset_lifecycle_status_check
      CHECK (status IN ('planned','stored','in_service','under_maintenance','warranty_claim','retired','disposed'));
  END IF;
END $$;

-- Backfill: site_id from site_ref (site code or id), project from the site.
UPDATE public.asset_lifecycle a
   SET site_id = s.id, project_id = coalesce(a.project_id, s.project_id)
  FROM public.sites s
 WHERE a.site_id IS NULL AND a.site_ref IS NOT NULL
   AND (s.site_code = a.site_ref OR s.id::text = a.site_ref);
UPDATE public.asset_lifecycle a
   SET project_id = s.project_id
  FROM public.sites s
 WHERE a.site_id = s.id AND a.project_id IS NULL AND s.project_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS asset_lifecycle_serial_live_idx
  ON public.asset_lifecycle (warehouse_serial_id)
  WHERE warehouse_serial_id IS NOT NULL AND removed_at IS NULL;
CREATE INDEX IF NOT EXISTS asset_lifecycle_site_status_idx
  ON public.asset_lifecycle (site_id, status) WHERE removed_at IS NULL;
CREATE INDEX IF NOT EXISTS asset_lifecycle_class_idx
  ON public.asset_lifecycle (asset_class) WHERE removed_at IS NULL;
CREATE INDEX IF NOT EXISTS asset_lifecycle_parent_idx
  ON public.asset_lifecycle (parent_asset_id) WHERE removed_at IS NULL;
CREATE INDEX IF NOT EXISTS asset_lifecycle_item_idx
  ON public.asset_lifecycle (item_id) WHERE removed_at IS NULL;

-- Asset history: one append-only row per create / patch / transition /
-- automatic event, so the detail page History tab and the audit agree.
CREATE TABLE IF NOT EXISTS public.asset_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id uuid NOT NULL REFERENCES public.asset_lifecycle(id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (event_type IN ('created','patched','transition','auto_created','auto_updated','pm_completed','meter_reading','disposal','imported')),
  from_status text,
  to_status text,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(detail) = 'object'),
  actor_id uuid REFERENCES public.users(id),
  reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS asset_events_asset_idx ON public.asset_events (asset_id, created_at DESC);
ALTER TABLE public.asset_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.asset_events FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'asset_events' AND policyname = 'rls_select') THEN
    CREATE POLICY rls_select ON public.asset_events FOR SELECT  TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (true);
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2. REL-16: om_pm_plans tied to assets (created only when absent).
--    A template is a plan row with asset_class set and asset_id NULL;
--    commissioning an asset copies its class templates into asset plans.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.om_pm_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'),
  title_en text NOT NULL,
  title_ar text,
  site_id uuid REFERENCES public.sites(id) ON DELETE SET NULL,
  region_id integer,
  asset_id uuid REFERENCES public.asset_lifecycle(id) ON DELETE CASCADE,
  asset_class text,
  is_template boolean NOT NULL DEFAULT false,
  template_id uuid REFERENCES public.om_pm_plans(id) ON DELETE SET NULL,
  trigger_kind text NOT NULL DEFAULT 'calendar' CHECK (trigger_kind IN ('calendar','meter')),
  interval_days integer CHECK (interval_days IS NULL OR interval_days > 0),
  meter_metric text,
  meter_threshold numeric(18,3) CHECK (meter_threshold IS NULL OR meter_threshold > 0),
  meter_last_value numeric(18,3),
  schedule_mode text NOT NULL DEFAULT 'completion' CHECK (schedule_mode IN ('completion','fixed')),
  next_due_at date,
  last_done_at date,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','done','cancelled')),
  version integer NOT NULL DEFAULT 1,
  created_by uuid REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz
);
-- Widen an om_pm_plans the O&M carrier created first, in place.
ALTER TABLE public.om_pm_plans
  ADD COLUMN IF NOT EXISTS asset_id uuid REFERENCES public.asset_lifecycle(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS asset_class text,
  ADD COLUMN IF NOT EXISTS is_template boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS template_id uuid,
  ADD COLUMN IF NOT EXISTS trigger_kind text NOT NULL DEFAULT 'calendar',
  ADD COLUMN IF NOT EXISTS interval_days integer,
  ADD COLUMN IF NOT EXISTS meter_metric text,
  ADD COLUMN IF NOT EXISTS meter_threshold numeric(18,3),
  ADD COLUMN IF NOT EXISTS meter_last_value numeric(18,3),
  ADD COLUMN IF NOT EXISTS schedule_mode text NOT NULL DEFAULT 'completion',
  ADD COLUMN IF NOT EXISTS next_due_at date,
  ADD COLUMN IF NOT EXISTS last_done_at date;
CREATE UNIQUE INDEX IF NOT EXISTS om_pm_plans_code_live_idx
  ON public.om_pm_plans (code) WHERE removed_at IS NULL;
CREATE INDEX IF NOT EXISTS om_pm_plans_asset_idx
  ON public.om_pm_plans (asset_id, status) WHERE removed_at IS NULL;
CREATE INDEX IF NOT EXISTS om_pm_plans_class_template_idx
  ON public.om_pm_plans (asset_class) WHERE is_template AND removed_at IS NULL;
CREATE INDEX IF NOT EXISTS om_pm_plans_due_idx
  ON public.om_pm_plans (next_due_at) WHERE status = 'active' AND removed_at IS NULL;
ALTER TABLE public.om_pm_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.om_pm_plans FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'om_pm_plans' AND policyname = 'rls_select') THEN
    CREATE POLICY rls_select ON public.om_pm_plans FOR SELECT  TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (true);
  END IF;
  -- om_tickets (O&M carrier) carries asset_id beside its free-text reference.
  IF to_regclass('public.om_tickets') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('public.om_tickets')
                      AND attname = 'asset_id' AND NOT attisdropped) THEN
      ALTER TABLE public.om_tickets
        ADD COLUMN asset_id uuid REFERENCES public.asset_lifecycle(id) ON DELETE SET NULL;
    END IF;
  END IF;
END $$;

-- Meter readings: the telemetry consumer for meter-triggered PM. A reading
-- that crosses a plan threshold makes that plan due immediately.
CREATE TABLE IF NOT EXISTS public.asset_meter_readings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  asset_id uuid NOT NULL REFERENCES public.asset_lifecycle(id) ON DELETE CASCADE,
  metric text NOT NULL CHECK (char_length(btrim(metric)) BETWEEN 1 AND 60),
  value numeric(18,3) NOT NULL,
  source text NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','telemetry','import')),
  read_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES public.users(id)
);
CREATE INDEX IF NOT EXISTS asset_meter_readings_asset_idx
  ON public.asset_meter_readings (asset_id, metric, read_at DESC);
ALTER TABLE public.asset_meter_readings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.asset_meter_readings FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'asset_meter_readings' AND policyname = 'rls_select') THEN
    CREATE POLICY rls_select ON public.asset_meter_readings FOR SELECT  TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (true);
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 3. REL-24: disposal / decommission requests.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.asset_disposal_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$'),
  asset_id uuid NOT NULL REFERENCES public.asset_lifecycle(id) ON DELETE CASCADE,
  state text NOT NULL DEFAULT 'proposed'
    CHECK (state IN ('proposed','approved','dismantling','disposed','rejected')),
  reason text NOT NULL,
  method text CHECK (method IS NULL OR method IN ('sale','scrap','return_to_supplier','write_off','transfer','other')),
  certificate_ref text,
  proceeds numeric(18,2) CHECK (proceeds IS NULL OR proceeds >= 0),
  currency text CHECK (currency IS NULL OR currency ~ '^[A-Z]{3}$'),
  steering_submission_id uuid,
  dismantle_record_id uuid,
  warehouse_return_record_id uuid,
  candidate_score jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(candidate_score) = 'object'),
  proposed_by uuid REFERENCES public.users(id),
  approved_by uuid REFERENCES public.users(id),
  proposed_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  closed_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS asset_disposal_requests_code_live_idx
  ON public.asset_disposal_requests (code) WHERE removed_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS asset_disposal_requests_open_asset_idx
  ON public.asset_disposal_requests (asset_id)
  WHERE removed_at IS NULL AND state IN ('proposed','approved','dismantling');
CREATE INDEX IF NOT EXISTS asset_disposal_requests_state_idx
  ON public.asset_disposal_requests (state, proposed_at DESC) WHERE removed_at IS NULL;
ALTER TABLE public.asset_disposal_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.asset_disposal_requests FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'asset_disposal_requests' AND policyname = 'rls_select') THEN
    CREATE POLICY rls_select ON public.asset_disposal_requests FOR SELECT  TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (true);
  END IF;
  IF to_regclass('public.steering_submissions') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'asset_disposal_steering_fk') THEN
    ALTER TABLE public.asset_disposal_requests
      ADD CONSTRAINT asset_disposal_steering_fk FOREIGN KEY (steering_submission_id)
      REFERENCES public.steering_submissions(id) ON DELETE SET NULL;
  END IF;
END $$;

-- corrective_work_orders gains asset_id beside asset_ref (the picker writes
-- both); guarded because that register is seeded after 999611 on a fresh
-- install, where the field arrives with its own carrier instead.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.register_definitions WHERE register_key = 'corrective_work_orders') THEN
    INSERT INTO public.register_fields
      (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order)
    VALUES ('corrective_work_orders', 'asset_id', 'Asset', 'الأصل', 'text', false, false, false, NULL, true, 'Links', 112)
    ON CONFLICT (register_key, code) DO NOTHING;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 4. Settings: four keys, all OFF by default, each with a live consumer.
-- ---------------------------------------------------------------------------
INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('assets.register', '{"enabled": false, "warranty_alert_days": 60, "maintenance_alert_days": 30}'::jsonb,
   'Asset register (REL-14): list, detail, CRUD, transitions, tree, history, import and export over asset_lifecycle. Off by default.', now()),
  ('assets.auto_create', '{"enabled": false, "dlp_months": 12, "groups": {}}'::jsonb,
   'Automatic asset creation (REL-15) from warehouse issue, as-built approval and handover, with per-item-group class, criticality and PM template rules. Off by default.', now()),
  ('assets.pm', '{"enabled": false, "next_due_mode": "completion"}'::jsonb,
   'Asset preventive maintenance (REL-16): class templates, calendar and meter triggers, completion updates the asset. Off by default.', now()),
  ('assets.decommission', '{"enabled": false, "min_age_years": 10, "cost_ratio": 0.6, "committee_id": null, "presenter_id": null}'::jsonb,
   'Decommission and refresh (REL-24): nightly candidates by age, condition, warranty, failures and repair cost, steering submission, dismantle and warehouse return. Off by default.', now())
ON CONFLICT (key) DO NOTHING;

DO $$ BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    INSERT INTO public.settings_registry
      (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at) VALUES
      ('assets.register', 'assets', 'object', '{"enabled": false, "warranty_alert_days": 60, "maintenance_alert_days": 30}'::jsonb,
       'admin_save_setting', '/assets', 'Asset register switch and alert windows (999611). Off by default.', '999611', now()),
      ('assets.auto_create', 'assets', 'object', '{"enabled": false, "dlp_months": 12, "groups": {}}'::jsonb,
       'admin_save_setting', '/assets', 'Automatic asset creation from receipt, issue, as-built and handover (999611). Off by default.', '999611', now()),
      ('assets.pm', 'assets', 'object', '{"enabled": false, "next_due_mode": "completion"}'::jsonb,
       'admin_save_setting', '/assets', 'Asset preventive maintenance templates and triggers (999611). Off by default.', '999611', now()),
      ('assets.decommission', 'assets', 'object', '{"enabled": false, "min_age_years": 10, "cost_ratio": 0.6, "committee_id": null, "presenter_id": null}'::jsonb,
       'admin_save_setting', '/assets', 'Decommission and refresh candidates and disposal flow (999611). Off by default.', '999611', now())
    ON CONFLICT (key) DO NOTHING;
  END IF;
  IF to_regclass('public.nav_item_catalogue') IS NOT NULL THEN
    INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
    VALUES ('assets', 'registers',
            coalesce((SELECT max(ord) FROM public.nav_item_catalogue WHERE default_group = 'registers'), 0) + 1,
            '999611')
    ON CONFLICT (key) DO NOTHING;
  END IF;
  IF to_regclass('public.job_registry') IS NOT NULL THEN
    INSERT INTO public.job_registry (code, label_en, label_ar, cadence, is_active) VALUES
      ('asset_decommission', 'Asset decommission candidates', 'مرشحو تقاعد الأصول', 'daily', false)
    ON CONFLICT (code) DO NOTHING;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 5. Settings doors, gate and scope.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.asset_settings(p_key text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb;
BEGIN
  d := CASE p_key
    WHEN 'assets.register' THEN '{"enabled": false, "warranty_alert_days": 60, "maintenance_alert_days": 30}'::jsonb
    WHEN 'assets.auto_create' THEN '{"enabled": false, "dlp_months": 12, "groups": {}}'::jsonb
    WHEN 'assets.pm' THEN '{"enabled": false, "next_due_mode": "completion"}'::jsonb
    WHEN 'assets.decommission' THEN '{"enabled": false, "min_age_years": 10, "cost_ratio": 0.6, "committee_id": null, "presenter_id": null}'::jsonb
    ELSE '{}'::jsonb END;
  SELECT s.value INTO v FROM public.settings s WHERE s.key = p_key;
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  RETURN d || v;
END $$;

CREATE OR REPLACE FUNCTION public.assets_settings_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL
     OR NOT (public.app_has_permission(public.app_actor(), 'assets', 'view')
             OR public.app_has_permission(public.app_actor(), 'assets', 'edit')
             OR public.app_actor_is_system_admin())
  THEN RAISE EXCEPTION 'no right to view asset settings' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'register', public.asset_settings('assets.register'),
    'auto_create', public.asset_settings('assets.auto_create'),
    'pm', public.asset_settings('assets.pm'),
    'decommission', public.asset_settings('assets.decommission'),
    'versions', jsonb_build_object(
      'assets.register', public.settings_etag('assets.register'),
      'assets.auto_create', public.settings_etag('assets.auto_create'),
      'assets.pm', public.settings_etag('assets.pm'),
      'assets.decommission', public.settings_etag('assets.decommission')));
END $$;


-- The register gate: the assets grant for the action, and the register
-- switch on. Off answers not_found, exactly like the 10948 pack.
CREATE OR REPLACE FUNCTION public.asset_gate(p_action text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL
     OR NOT (public.app_has_permission(public.app_actor(), 'assets', p_action::"PermissionAction")
             OR public.app_actor_is_system_admin())
  THEN RAISE EXCEPTION 'no right to use assets' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce((public.asset_settings('assets.register') ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('not_found'); END IF;
END $$;

-- Scope of one asset for the caller: its site region must be held for the
-- assets view grant and its project must be visible; an asset with no site
-- is visible to a System Admin and to holders of every region only.
CREATE OR REPLACE FUNCTION public.asset_visible(p_site_id uuid, p_project_id uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs int[] := public.wf_actor_regions('assets', 'view'); r record;
BEGIN
  IF public.app_actor() IS NULL THEN RETURN false; END IF;
  IF public.app_actor_is_system_admin() THEN RETURN true; END IF;
  IF p_site_id IS NULL THEN RETURN regs IS NULL; END IF;
  SELECT s.region_id, s.project_id INTO r FROM public.sites s WHERE s.id = p_site_id;
  IF NOT FOUND THEN RETURN false; END IF;
  IF regs IS NOT NULL AND NOT (r.region_id = ANY (regs)) THEN RETURN false; END IF;
  RETURN public.app_project_visible(coalesce(p_project_id, r.project_id));
END $$;

CREATE OR REPLACE FUNCTION public.asset_row_json(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a public.asset_lifecycle%ROWTYPE;
        st jsonb := public.asset_settings('assets.register'); age_months numeric; book numeric;
BEGIN
  SELECT * INTO a FROM public.asset_lifecycle WHERE id = p_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  age_months := CASE WHEN coalesce(a.commissioned_at, a.installed_date) IS NOT NULL
    THEN greatest(0, extract(epoch FROM (current_date - coalesce(a.commissioned_at, a.installed_date))) / 2629800.0) END;
  book := CASE WHEN a.purchase_cost IS NOT NULL AND a.useful_life_months IS NOT NULL AND age_months IS NOT NULL
    THEN greatest(coalesce(a.salvage_value, 0),
      a.purchase_cost - (a.purchase_cost - coalesce(a.salvage_value, 0))
        * least(1, age_months / a.useful_life_months)) END;
  RETURN to_jsonb(a) || jsonb_build_object(
    'site_code', (SELECT s.site_code FROM public.sites s WHERE s.id = a.site_id),
    'site_name', (SELECT s.name FROM public.sites s WHERE s.id = a.site_id),
    'item_code', (SELECT i.item_code FROM public.warehouse_items i WHERE i.id = a.item_id),
    'item_name', (SELECT i.name FROM public.warehouse_items i WHERE i.id = a.item_id),
    'parent_code', (SELECT p.code FROM public.asset_lifecycle p WHERE p.id = a.parent_asset_id),
    'age_years', CASE WHEN age_months IS NULL THEN NULL ELSE round(age_months / 12.0, 2) END,
    'book_value', CASE WHEN book IS NULL THEN NULL ELSE round(book, 2) END,
    'warranty_days_left', CASE WHEN a.warranty_end IS NOT NULL THEN a.warranty_end - current_date END,
    'warranty_expiring', (a.warranty_end IS NOT NULL AND a.warranty_end >= current_date
      AND a.warranty_end - current_date <= coalesce((st ->> 'warranty_alert_days')::int, 60)
      AND a.status NOT IN ('retired','disposed')),
    'next_maintenance_date', CASE WHEN a.last_maintenance_date IS NOT NULL AND a.maintenance_interval_days IS NOT NULL
      THEN a.last_maintenance_date + a.maintenance_interval_days END,
    'maintenance_due', (a.last_maintenance_date IS NOT NULL AND a.maintenance_interval_days IS NOT NULL
      AND a.last_maintenance_date + a.maintenance_interval_days
          <= current_date + coalesce((st ->> 'maintenance_alert_days')::int, 30)
      AND a.status NOT IN ('retired','disposed')));
END $$;

CREATE OR REPLACE FUNCTION public.asset_event_write(
  p_asset uuid, p_type text, p_from text, p_to text, p_detail jsonb, p_reason text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  INSERT INTO public.asset_events (asset_id, event_type, from_status, to_status, detail, actor_id, reason)
  VALUES (p_asset, p_type, p_from, p_to, coalesce(p_detail, '{}'::jsonb), public.app_actor(), nullif(btrim(coalesce(p_reason, '')), ''));
END $$;

-- ---------------------------------------------------------------------------
-- 6. REL-14: register doors (list, get, create/patch, transition, tree,
--    history, import, export). Patch semantics: a field present with JSON
--    null is unchanged, so re-saving a title never blanks warranty dates.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.asset_list_json(p_filters jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE lim int := least(greatest(coalesce((p_filters ->> 'limit')::int, 100), 1), 500);
        off int := greatest(coalesce((p_filters ->> 'offset')::int, 0), 0);
BEGIN
  PERFORM public.asset_gate('view');
  RETURN jsonb_build_object(
    'total', (SELECT count(*) FROM public.asset_lifecycle a
               WHERE a.removed_at IS NULL AND public.asset_visible(a.site_id, a.project_id)
                 AND (nullif(p_filters ->> 'status', '') IS NULL OR a.status = p_filters ->> 'status')
                 AND (nullif(p_filters ->> 'asset_class', '') IS NULL OR a.asset_class = p_filters ->> 'asset_class')
                 AND (nullif(p_filters ->> 'site_id', '') IS NULL OR a.site_id = (p_filters ->> 'site_id')::uuid)
                 AND (nullif(p_filters ->> 'project_id', '') IS NULL OR a.project_id = (p_filters ->> 'project_id')::uuid)
                 AND (nullif(p_filters ->> 'search', '') IS NULL
                      OR a.code ILIKE '%' || (p_filters ->> 'search') || '%'
                      OR a.title_en ILIKE '%' || (p_filters ->> 'search') || '%'
                      OR coalesce(a.serial_no, '') ILIKE '%' || (p_filters ->> 'search') || '%')),
    'items', coalesce((SELECT jsonb_agg(public.asset_row_json(a.id) ORDER BY a.code)
               FROM (SELECT * FROM public.asset_lifecycle x
                      WHERE x.removed_at IS NULL AND public.asset_visible(x.site_id, x.project_id)
                        AND (nullif(p_filters ->> 'status', '') IS NULL OR x.status = p_filters ->> 'status')
                        AND (nullif(p_filters ->> 'asset_class', '') IS NULL OR x.asset_class = p_filters ->> 'asset_class')
                        AND (nullif(p_filters ->> 'site_id', '') IS NULL OR x.site_id = (p_filters ->> 'site_id')::uuid)
                        AND (nullif(p_filters ->> 'project_id', '') IS NULL OR x.project_id = (p_filters ->> 'project_id')::uuid)
                        AND (nullif(p_filters ->> 'search', '') IS NULL
                             OR x.code ILIKE '%' || (p_filters ->> 'search') || '%'
                             OR x.title_en ILIKE '%' || (p_filters ->> 'search') || '%'
                             OR coalesce(x.serial_no, '') ILIKE '%' || (p_filters ->> 'search') || '%')
                      ORDER BY x.code LIMIT lim OFFSET off) a), '[]'::jsonb),
    'by_status', coalesce((SELECT jsonb_object_agg(status, n) FROM (
               SELECT a.status, count(*) AS n FROM public.asset_lifecycle a
                WHERE a.removed_at IS NULL AND public.asset_visible(a.site_id, a.project_id)
                GROUP BY a.status) s), '{}'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.asset_get_json(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a public.asset_lifecycle%ROWTYPE;
BEGIN
  PERFORM public.asset_gate('view');
  SELECT * INTO a FROM public.asset_lifecycle WHERE id = p_id AND removed_at IS NULL;
  IF NOT FOUND OR NOT public.asset_visible(a.site_id, a.project_id) THEN
    PERFORM public.wf_err('not_found'); END IF;
  RETURN public.asset_row_json(a.id) || jsonb_build_object(
    'children', coalesce((SELECT jsonb_agg(public.asset_row_json(c.id) ORDER BY c.code)
                            FROM public.asset_lifecycle c
                           WHERE c.parent_asset_id = a.id AND c.removed_at IS NULL
                             AND public.asset_visible(c.site_id, c.project_id)), '[]'::jsonb),
    'pm_plans', coalesce((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.next_due_at NULLS LAST, p.code)
                            FROM public.om_pm_plans p
                           WHERE p.asset_id = a.id AND p.removed_at IS NULL), '[]'::jsonb),
    'meter_readings', coalesce((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.read_at DESC)
                            FROM (SELECT * FROM public.asset_meter_readings
                                   WHERE asset_id = a.id ORDER BY read_at DESC LIMIT 50) m), '[]'::jsonb),
    'disposal_requests', coalesce((SELECT jsonb_agg(to_jsonb(d) ORDER BY d.proposed_at DESC)
                            FROM public.asset_disposal_requests d
                           WHERE d.asset_id = a.id AND d.removed_at IS NULL), '[]'::jsonb),
    'work_orders', coalesce((SELECT jsonb_agg(jsonb_build_object(
                              'entity_id', r.entity_id, 'state', r.state,
                              'asset_ref', r.data ->> 'asset_ref', 'title', r.data ->> 'title',
                              'site_id', r.site_id) ORDER BY r.created_at DESC)
                            FROM public.register_records r
                           WHERE r.register_key = 'corrective_work_orders' AND r.is_current
                             AND (r.data ->> 'asset_id' = a.id::text OR r.data ->> 'asset_ref' = a.code)), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.asset_save_json(p_body jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); a public.asset_lifecycle%ROWTYPE; nid uuid;
        site_row record; creating boolean := nullif(p_body ->> 'id', '') IS NULL;
BEGIN
  PERFORM public.asset_gate(CASE WHEN creating THEN 'create' ELSE 'edit' END);
  PERFORM public.calc_require_reason(p_reason);
  IF creating AND (coalesce(btrim(p_body ->> 'code'), '') = ''
                   OR coalesce(btrim(p_body ->> 'title_en'), '') = '') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/code', 'required', 'A code and an English title are required.')));
  END IF;
  IF NOT creating THEN
    SELECT * INTO a FROM public.asset_lifecycle
     WHERE id = (p_body ->> 'id')::uuid AND removed_at IS NULL FOR UPDATE;
    IF NOT FOUND OR NOT public.asset_visible(a.site_id, a.project_id) THEN
      PERFORM public.wf_err('not_found'); END IF;
    IF nullif(p_body ->> 'version', '') IS NOT NULL
       AND (p_body ->> 'version')::int <> a.version THEN
      PERFORM public.wf_err('precondition_failed'); END IF;
  END IF;
  -- Resolve the site (id, else site_ref import text) and its project.
  IF nullif(p_body ->> 'site_id', '') IS NOT NULL THEN
    SELECT s.id, s.site_code, s.project_id INTO site_row FROM public.sites s
     WHERE s.id = (p_body ->> 'site_id')::uuid;
  ELSIF nullif(p_body ->> 'site_ref', '') IS NOT NULL THEN
    SELECT s.id, s.site_code, s.project_id INTO site_row FROM public.sites s
     WHERE s.site_code = p_body ->> 'site_ref' OR s.id::text = p_body ->> 'site_ref' LIMIT 1;
  END IF;
  IF creating THEN
    INSERT INTO public.asset_lifecycle (
      code, asset_ref, site_ref, site_id, project_id, parent_asset_id, item_id,
      warehouse_serial_id, serial_no, asset_kind, asset_class, criticality,
      title_en, title_ar, manufacturer, model, firmware, installed_date,
      commissioned_at, warranty_start, warranty_end, maintenance_interval_days,
      last_maintenance_date, condition, replacement_due, owner_id, status,
      purchase_cost, currency, cost_source_ref, contract_record_id,
      contractor_record_id, useful_life_months, salvage_value, quantity,
      custody, custom, created_by, updated_by)
    VALUES (
      btrim(p_body ->> 'code'),
      coalesce(nullif(btrim(p_body ->> 'asset_ref'), ''), btrim(p_body ->> 'code')),
      coalesce(site_row.site_code, nullif(p_body ->> 'site_ref', '')),
      site_row.id,
      coalesce(nullif(p_body ->> 'project_id', '')::uuid, site_row.project_id),
      nullif(p_body ->> 'parent_asset_id', '')::uuid,
      nullif(p_body ->> 'item_id', '')::uuid,
      nullif(p_body ->> 'warehouse_serial_id', '')::uuid,
      nullif(btrim(p_body ->> 'serial_no'), ''),
      nullif(p_body ->> 'asset_kind', ''), nullif(p_body ->> 'asset_class', ''),
      nullif(p_body ->> 'criticality', ''),
      btrim(p_body ->> 'title_en'), nullif(p_body ->> 'title_ar', ''),
      nullif(p_body ->> 'manufacturer', ''), nullif(p_body ->> 'model', ''),
      nullif(p_body ->> 'firmware', ''),
      nullif(p_body ->> 'installed_date', '')::date,
      nullif(p_body ->> 'commissioned_at', '')::date,
      nullif(p_body ->> 'warranty_start', '')::date,
      nullif(p_body ->> 'warranty_end', '')::date,
      nullif(p_body ->> 'maintenance_interval_days', '')::int,
      nullif(p_body ->> 'last_maintenance_date', '')::date,
      nullif(p_body ->> 'condition', ''),
      nullif(p_body ->> 'replacement_due', '')::date,
      nullif(p_body ->> 'owner_id', '')::uuid,
      coalesce(nullif(p_body ->> 'status', ''), 'planned'),
      nullif(p_body ->> 'purchase_cost', '')::numeric,
      nullif(p_body ->> 'currency', ''), nullif(p_body ->> 'cost_source_ref', ''),
      nullif(p_body ->> 'contract_record_id', '')::uuid,
      nullif(p_body ->> 'contractor_record_id', '')::uuid,
      nullif(p_body ->> 'useful_life_months', '')::int,
      nullif(p_body ->> 'salvage_value', '')::numeric,
      coalesce(nullif(p_body ->> 'quantity', '')::numeric, 1),
      nullif(p_body ->> 'custody', ''),
      coalesce(p_body -> 'custom', '{}'::jsonb), actor, actor)
    RETURNING id INTO nid;
    PERFORM public.asset_event_write(nid, 'created', NULL,
      coalesce(nullif(p_body ->> 'status', ''), 'planned'),
      jsonb_build_object('code', p_body ->> 'code'), p_reason);
  ELSE
    -- Patch: present-and-non-null wins; absent or JSON null is unchanged.
    UPDATE public.asset_lifecycle SET
      asset_ref = coalesce(nullif(p_body ->> 'asset_ref', ''), asset_ref),
      site_ref = coalesce(site_row.site_code, nullif(p_body ->> 'site_ref', ''), site_ref),
      site_id = coalesce(site_row.id, site_id),
      project_id = coalesce(nullif(p_body ->> 'project_id', '')::uuid, site_row.project_id, project_id),
      parent_asset_id = coalesce(nullif(p_body ->> 'parent_asset_id', '')::uuid, parent_asset_id),
      item_id = coalesce(nullif(p_body ->> 'item_id', '')::uuid, item_id),
      warehouse_serial_id = coalesce(nullif(p_body ->> 'warehouse_serial_id', '')::uuid, warehouse_serial_id),
      serial_no = coalesce(nullif(p_body ->> 'serial_no', ''), serial_no),
      asset_kind = coalesce(nullif(p_body ->> 'asset_kind', ''), asset_kind),
      asset_class = coalesce(nullif(p_body ->> 'asset_class', ''), asset_class),
      criticality = coalesce(nullif(p_body ->> 'criticality', ''), criticality),
      title_en = coalesce(nullif(btrim(p_body ->> 'title_en'), ''), title_en),
      title_ar = coalesce(nullif(p_body ->> 'title_ar', ''), title_ar),
      manufacturer = coalesce(nullif(p_body ->> 'manufacturer', ''), manufacturer),
      model = coalesce(nullif(p_body ->> 'model', ''), model),
      firmware = coalesce(nullif(p_body ->> 'firmware', ''), firmware),
      installed_date = coalesce(nullif(p_body ->> 'installed_date', '')::date, installed_date),
      commissioned_at = coalesce(nullif(p_body ->> 'commissioned_at', '')::date, commissioned_at),
      warranty_start = coalesce(nullif(p_body ->> 'warranty_start', '')::date, warranty_start),
      warranty_end = coalesce(nullif(p_body ->> 'warranty_end', '')::date, warranty_end),
      maintenance_interval_days = coalesce(nullif(p_body ->> 'maintenance_interval_days', '')::int, maintenance_interval_days),
      last_maintenance_date = coalesce(nullif(p_body ->> 'last_maintenance_date', '')::date, last_maintenance_date),
      condition = coalesce(nullif(p_body ->> 'condition', ''), condition),
      replacement_due = coalesce(nullif(p_body ->> 'replacement_due', '')::date, replacement_due),
      owner_id = coalesce(nullif(p_body ->> 'owner_id', '')::uuid, owner_id),
      purchase_cost = coalesce(nullif(p_body ->> 'purchase_cost', '')::numeric, purchase_cost),
      currency = coalesce(nullif(p_body ->> 'currency', ''), currency),
      cost_source_ref = coalesce(nullif(p_body ->> 'cost_source_ref', ''), cost_source_ref),
      contract_record_id = coalesce(nullif(p_body ->> 'contract_record_id', '')::uuid, contract_record_id),
      contractor_record_id = coalesce(nullif(p_body ->> 'contractor_record_id', '')::uuid, contractor_record_id),
      useful_life_months = coalesce(nullif(p_body ->> 'useful_life_months', '')::int, useful_life_months),
      salvage_value = coalesce(nullif(p_body ->> 'salvage_value', '')::numeric, salvage_value),
      quantity = coalesce(nullif(p_body ->> 'quantity', '')::numeric, quantity),
      custody = coalesce(nullif(p_body ->> 'custody', ''), custody),
      custom = CASE WHEN p_body -> 'custom' IS NOT NULL AND jsonb_typeof(p_body -> 'custom') = 'object'
                    THEN custom || (p_body -> 'custom') ELSE custom END,
      version = version + 1, updated_by = actor, updated_at = now()
    WHERE id = a.id RETURNING id INTO nid;
    PERFORM public.asset_event_write(nid, 'patched', a.status, a.status,
      jsonb_build_object('fields', (SELECT coalesce(jsonb_agg(k), '[]'::jsonb)
                                      FROM jsonb_object_keys(p_body) k)), p_reason);
  END IF;
  PERFORM public.log_audit_write(
    CASE WHEN creating THEN 'asset_create' ELSE 'asset_patch' END,
    'asset', nid::text, NULL,
    jsonb_build_object('code', coalesce(p_body ->> 'code', a.code)), btrim(p_reason));
  RETURN public.asset_row_json(nid);
END $$;

CREATE OR REPLACE FUNCTION public.asset_transition_allowed(p_from text, p_to text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT CASE p_from
    WHEN 'planned' THEN p_to IN ('stored','in_service','retired','disposed')
    WHEN 'stored' THEN p_to IN ('planned','in_service','retired','disposed')
    WHEN 'in_service' THEN p_to IN ('stored','under_maintenance','warranty_claim','retired','disposed')
    WHEN 'under_maintenance' THEN p_to IN ('in_service','warranty_claim','retired','disposed')
    WHEN 'warranty_claim' THEN p_to IN ('in_service','under_maintenance','retired','disposed')
    WHEN 'retired' THEN p_to IN ('stored','disposed')
    ELSE false END
$$;

CREATE OR REPLACE FUNCTION public.asset_transition_json(
  p_id uuid, p_to text, p_reason text, p_extra jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); a public.asset_lifecycle%ROWTYPE; plans int := 0;
BEGIN
  PERFORM public.asset_gate('edit');
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO a FROM public.asset_lifecycle WHERE id = p_id AND removed_at IS NULL FOR UPDATE;
  IF NOT FOUND OR NOT public.asset_visible(a.site_id, a.project_id) THEN
    PERFORM public.wf_err('not_found'); END IF;
  IF NOT public.asset_transition_allowed(a.status, p_to) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/to_status', 'invalid_transition',
        'An asset cannot move from ' || a.status || ' to ' || coalesce(p_to, '') || '.')));
  END IF;
  UPDATE public.asset_lifecycle SET
    status = p_to,
    commissioned_at = CASE WHEN p_to = 'in_service'
      THEN coalesce(nullif(p_extra ->> 'commissioned_at', '')::date, commissioned_at, current_date)
      ELSE commissioned_at END,
    installed_date = CASE WHEN p_to = 'in_service'
      THEN coalesce(installed_date, nullif(p_extra ->> 'installed_date', '')::date, current_date)
      ELSE installed_date END,
    retired_at = CASE WHEN p_to IN ('retired','disposed')
      THEN coalesce(retired_at, current_date) ELSE retired_at END,
    disposal_method = CASE WHEN p_to = 'disposed'
      THEN coalesce(nullif(p_extra ->> 'disposal_method', ''), disposal_method) ELSE disposal_method END,
    condition = coalesce(nullif(p_extra ->> 'condition', ''), condition),
    custody = CASE WHEN p_to = 'stored' THEN 'warehouse'
                   WHEN p_to = 'in_service' THEN coalesce(nullif(p_extra ->> 'custody', ''), custody)
                   ELSE custody END,
    version = version + 1, updated_by = actor, updated_at = now()
  WHERE id = a.id;
  PERFORM public.asset_event_write(a.id, 'transition', a.status, p_to, coalesce(p_extra, '{}'::jsonb), p_reason);
  PERFORM public.log_audit_write('asset_transition', 'asset', a.id::text,
    jsonb_build_object('status', a.status), jsonb_build_object('status', p_to), btrim(p_reason));
  -- REL-16: commissioning creates the class PM plans.
  IF p_to = 'in_service' THEN
    plans := public.asset_pm_commission(a.id);
  END IF;
  RETURN public.asset_row_json(a.id) || jsonb_build_object('pm_plans_created', plans);
END $$;

CREATE OR REPLACE FUNCTION public.asset_tree_json(p_root uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.asset_gate('view');
  RETURN jsonb_build_object('items', coalesce((
    WITH RECURSIVE tree AS (
      SELECT a.*, 0 AS depth FROM public.asset_lifecycle a
       WHERE a.removed_at IS NULL AND public.asset_visible(a.site_id, a.project_id)
         AND (CASE WHEN p_root IS NULL THEN a.parent_asset_id IS NULL ELSE a.id = p_root END)
      UNION ALL
      SELECT c.*, t.depth + 1 FROM public.asset_lifecycle c
        JOIN tree t ON c.parent_asset_id = t.id
       WHERE c.removed_at IS NULL AND public.asset_visible(c.site_id, c.project_id) AND t.depth < 20
    )
    SELECT jsonb_agg(public.asset_row_json(t.id) || jsonb_build_object('depth', t.depth)
                     ORDER BY t.depth, t.code) FROM tree t), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.asset_history_json(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a public.asset_lifecycle%ROWTYPE;
BEGIN
  PERFORM public.asset_gate('view');
  SELECT * INTO a FROM public.asset_lifecycle WHERE id = p_id AND removed_at IS NULL;
  IF NOT FOUND OR NOT public.asset_visible(a.site_id, a.project_id) THEN
    PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(to_jsonb(e) ORDER BY e.created_at DESC)
      FROM public.asset_events e WHERE e.asset_id = p_id), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.asset_import_json(p_rows jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb; created int := 0; patched int := 0; errs jsonb := '[]'::jsonb; i int := 0; existing uuid;
BEGIN
  PERFORM public.asset_gate('import');
  PERFORM public.calc_require_reason(p_reason);
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) > 1000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/rows', 'invalid', 'Up to 1000 asset rows.')));
  END IF;
  FOR r IN SELECT value FROM jsonb_array_elements(p_rows) LOOP
    i := i + 1;
    BEGIN
      SELECT id INTO existing FROM public.asset_lifecycle
       WHERE code = btrim(r ->> 'code') AND removed_at IS NULL;
      IF existing IS NOT NULL THEN
        PERFORM public.asset_save_json(r || jsonb_build_object('id', existing), p_reason);
        patched := patched + 1;
      ELSE
        PERFORM public.asset_save_json(r, p_reason);
        created := created + 1;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      errs := errs || jsonb_build_object('row', i, 'code', r ->> 'code', 'error', SQLERRM);
    END;
  END LOOP;
  RETURN jsonb_build_object('created', created, 'patched', patched, 'errors', errs);
END $$;

CREATE OR REPLACE FUNCTION public.asset_export_json(p_filters jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.asset_gate('export');
  RETURN public.asset_list_json(coalesce(p_filters, '{}'::jsonb) || '{"limit": 500, "offset": 0}'::jsonb);
END $$;

-- ---------------------------------------------------------------------------
-- 7. REL-15: automatic creation. asset_upsert_from_serial is the one bridge
--    from warehouse_serials to asset_lifecycle; it is idempotent by serial
--    and honours the per-item-group rules in assets.auto_create.groups
--    ({item_group: {asset_class, criticality, pm_template_code}}). While the
--    switch is off it writes nothing and answers NULL.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.asset_auto_rule(p_item_group text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE g jsonb := public.asset_settings('assets.auto_create') -> 'groups';
BEGIN
  IF g IS NULL OR jsonb_typeof(g) <> 'object' THEN RETURN '{}'::jsonb; END IF;
  RETURN coalesce(g -> p_item_group, g -> '*', '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.asset_upsert_from_serial(
  p_serial_id uuid, p_site_id uuid DEFAULT NULL, p_source text DEFAULT 'warehouse_issue',
  p_status text DEFAULT NULL, p_extra jsonb DEFAULT '{}'::jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s record; a public.asset_lifecycle%ROWTYPE; rule jsonb; nid uuid;
        want_status text; site_row record; actor uuid := public.app_actor();
BEGIN
  IF NOT coalesce((public.asset_settings('assets.auto_create') ->> 'enabled')::boolean, false) THEN
    RETURN NULL; END IF;
  SELECT ws.*, wi.item_code, wi.item_group, wi.name AS item_name
    INTO s FROM public.warehouse_serials ws
    JOIN public.warehouse_items wi ON wi.id = ws.item_id
   WHERE ws.id = p_serial_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  rule := public.asset_auto_rule(s.item_group);
  want_status := coalesce(p_status, CASE p_source
    WHEN 'as_built' THEN 'in_service'
    WHEN 'handover' THEN 'in_service'
    WHEN 'receipt' THEN 'stored'
    ELSE 'planned' END);
  SELECT st.id, st.site_code, st.project_id INTO site_row FROM public.sites st
   WHERE st.id = coalesce(p_site_id, s.site_id);
  SELECT * INTO a FROM public.asset_lifecycle
   WHERE warehouse_serial_id = s.id AND removed_at IS NULL FOR UPDATE;
  IF FOUND THEN
    -- Replay-safe: only forward moves and still-empty facts are filled.
    UPDATE public.asset_lifecycle SET
      site_id = coalesce(site_row.id, site_id),
      site_ref = coalesce(site_row.site_code, site_ref),
      project_id = coalesce(site_row.project_id, project_id),
      item_id = coalesce(item_id, s.item_id),
      serial_no = coalesce(serial_no, s.serial_no),
      asset_class = coalesce(asset_class, nullif(rule ->> 'asset_class', '')),
      criticality = coalesce(criticality, nullif(rule ->> 'criticality', '')),
      status = CASE WHEN status IN ('retired','disposed') THEN status
                    WHEN want_status = 'in_service' THEN 'in_service'
                    WHEN status = 'stored' AND want_status = 'planned' THEN 'planned'
                    ELSE status END,
      installed_date = CASE WHEN want_status = 'in_service'
        THEN coalesce(installed_date, nullif(p_extra ->> 'installed_date', '')::date, current_date)
        ELSE installed_date END,
      commissioned_at = CASE WHEN want_status = 'in_service'
        THEN coalesce(commissioned_at, nullif(p_extra ->> 'installed_date', '')::date, current_date)
        ELSE commissioned_at END,
      warranty_start = coalesce(warranty_start, nullif(p_extra ->> 'warranty_start', '')::date),
      warranty_end = coalesce(warranty_end, nullif(p_extra ->> 'warranty_end', '')::date),
      custody = coalesce(nullif(p_extra ->> 'custody', ''), custody),
      version = version + 1, updated_by = coalesce(actor, updated_by), updated_at = now()
    WHERE id = a.id RETURNING id INTO nid;
    PERFORM public.asset_event_write(nid, 'auto_updated', a.status, want_status,
      jsonb_build_object('source', p_source, 'serial_no', s.serial_no), p_source);
    RETURN nid;
  END IF;
  INSERT INTO public.asset_lifecycle (
    code, asset_ref, site_ref, site_id, project_id, item_id, warehouse_serial_id,
    serial_no, asset_kind, asset_class, criticality, title_en, status,
    installed_date, commissioned_at, warranty_start, warranty_end, custody,
    custom, created_by, updated_by)
  VALUES (
    left(regexp_replace(s.item_code || '-' || s.serial_no, '[^A-Za-z0-9._-]', '-', 'g'), 64),
    s.serial_no, site_row.site_code, site_row.id, site_row.project_id,
    s.item_id, s.id, s.serial_no, s.item_group,
    nullif(rule ->> 'asset_class', ''), nullif(rule ->> 'criticality', ''),
    s.item_name, want_status,
    CASE WHEN want_status = 'in_service'
      THEN coalesce(nullif(p_extra ->> 'installed_date', '')::date, current_date) END,
    CASE WHEN want_status = 'in_service'
      THEN coalesce(nullif(p_extra ->> 'installed_date', '')::date, current_date) END,
    nullif(p_extra ->> 'warranty_start', '')::date,
    nullif(p_extra ->> 'warranty_end', '')::date,
    coalesce(nullif(p_extra ->> 'custody', ''),
             CASE WHEN want_status = 'stored' THEN 'warehouse' ELSE 'project' END),
    jsonb_build_object('auto_source', p_source, 'item_group', s.item_group,
                       'pm_template_code', rule ->> 'pm_template_code'),
    coalesce(actor, (SELECT id FROM public.users ORDER BY created_at LIMIT 1)),
    coalesce(actor, (SELECT id FROM public.users ORDER BY created_at LIMIT 1)))
  ON CONFLICT (code) WHERE removed_at IS NULL DO UPDATE SET
    warehouse_serial_id = coalesce(public.asset_lifecycle.warehouse_serial_id, EXCLUDED.warehouse_serial_id),
    version = public.asset_lifecycle.version + 1, updated_at = now()
  RETURNING id INTO nid;
  PERFORM public.asset_event_write(nid, 'auto_created', NULL, want_status,
    jsonb_build_object('source', p_source, 'serial_no', s.serial_no, 'item_code', s.item_code), p_source);
  PERFORM public.log_audit_write('asset_auto_create', 'asset', nid::text, NULL,
    jsonb_build_object('source', p_source, 'serial_no', s.serial_no), p_source);
  IF want_status = 'in_service' THEN
    PERFORM public.asset_pm_commission(nid);
  END IF;
  RETURN nid;
END $$;

-- Bulk items without serials become one asset with quantity, per site+item.
CREATE OR REPLACE FUNCTION public.asset_upsert_bulk(
  p_item_id uuid, p_site_id uuid, p_quantity numeric, p_source text DEFAULT 'as_built') RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE it record; site_row record; rule jsonb; nid uuid; actor uuid := public.app_actor();
BEGIN
  IF NOT coalesce((public.asset_settings('assets.auto_create') ->> 'enabled')::boolean, false)
     OR p_quantity IS NULL OR p_quantity <= 0 OR p_site_id IS NULL THEN
    RETURN NULL; END IF;
  SELECT * INTO it FROM public.warehouse_items WHERE id = p_item_id;
  IF NOT FOUND OR it.serialised THEN RETURN NULL; END IF;
  SELECT st.id, st.site_code, st.project_id INTO site_row FROM public.sites st WHERE st.id = p_site_id;
  IF NOT FOUND THEN RETURN NULL; END IF;
  rule := public.asset_auto_rule(it.item_group);
  SELECT id INTO nid FROM public.asset_lifecycle
   WHERE item_id = p_item_id AND site_id = p_site_id AND warehouse_serial_id IS NULL
     AND removed_at IS NULL AND status NOT IN ('retired','disposed') LIMIT 1;
  IF nid IS NOT NULL THEN
    UPDATE public.asset_lifecycle SET quantity = p_quantity, status = 'in_service',
      installed_date = coalesce(installed_date, current_date),
      version = version + 1, updated_at = now() WHERE id = nid;
    PERFORM public.asset_event_write(nid, 'auto_updated', NULL, 'in_service',
      jsonb_build_object('source', p_source, 'quantity', p_quantity), p_source);
    RETURN nid;
  END IF;
  INSERT INTO public.asset_lifecycle (
    code, asset_ref, site_ref, site_id, project_id, item_id, asset_kind,
    asset_class, criticality, title_en, status, quantity, installed_date,
    commissioned_at, custody, custom, created_by, updated_by)
  VALUES (
    left(regexp_replace(site_row.site_code || '-' || it.item_code, '[^A-Za-z0-9._-]', '-', 'g'), 64),
    it.item_code, site_row.site_code, site_row.id, site_row.project_id, it.id,
    it.item_group, nullif(rule ->> 'asset_class', ''), nullif(rule ->> 'criticality', ''),
    it.name, 'in_service', p_quantity, current_date, current_date, 'project',
    jsonb_build_object('auto_source', p_source, 'bulk', true),
    coalesce(actor, (SELECT id FROM public.users ORDER BY created_at LIMIT 1)),
    coalesce(actor, (SELECT id FROM public.users ORDER BY created_at LIMIT 1)))
  ON CONFLICT (code) WHERE removed_at IS NULL DO UPDATE SET
    quantity = EXCLUDED.quantity, version = public.asset_lifecycle.version + 1, updated_at = now()
  RETURNING id INTO nid;
  PERFORM public.asset_event_write(nid, 'auto_created', NULL, 'in_service',
    jsonb_build_object('source', p_source, 'quantity', p_quantity, 'bulk', true), p_source);
  PERFORM public.asset_pm_commission(nid);
  RETURN nid;
END $$;

-- Reconciliation: serials on a site without an asset, and assets whose
-- serial is no longer on their site.
CREATE OR REPLACE FUNCTION public.asset_reconcile_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.asset_gate('view');
  RETURN jsonb_build_object(
    'serials_without_asset', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'serial_id', ws.id, 'serial_no', ws.serial_no, 'item_code', wi.item_code,
        'site_id', ws.site_id, 'status', ws.status) ORDER BY ws.serial_no)
      FROM public.warehouse_serials ws
      JOIN public.warehouse_items wi ON wi.id = ws.item_id
     WHERE ws.site_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM public.asset_lifecycle a
                        WHERE a.warehouse_serial_id = ws.id AND a.removed_at IS NULL)
       AND public.asset_visible(ws.site_id, NULL)), '[]'::jsonb),
    'assets_without_serial_on_site', coalesce((SELECT jsonb_agg(public.asset_row_json(a.id) ORDER BY a.code)
      FROM public.asset_lifecycle a
      JOIN public.warehouse_serials ws ON ws.id = a.warehouse_serial_id
     WHERE a.removed_at IS NULL AND a.status NOT IN ('retired','disposed')
       AND ws.site_id IS DISTINCT FROM a.site_id
       AND public.asset_visible(a.site_id, a.project_id)), '[]'::jsonb));
END $$;

-- The register hook. Runs after z_wh_on_state (zzz_ name), so warehouse
-- serials already carry their posted site/status when this reads them.
CREATE OR REPLACE FUNCTION public.asset_register_event() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE m record; ln record; ser record; dlp int; pac date;
BEGIN
  IF NEW.state <> 'approved' OR OLD.state = 'approved' THEN RETURN NULL; END IF;
  IF NOT coalesce((public.asset_settings('assets.auto_create') ->> 'enabled')::boolean, false) THEN
    RETURN NULL; END IF;

  IF NEW.register_key = 'warehouse' THEN
    SELECT * INTO m FROM public.wh_movements WHERE entity_id = NEW.entity_id;
    IF NOT FOUND THEN RETURN NULL; END IF;
    FOR ln IN SELECT * FROM public.wh_movement_lines WHERE movement_id = m.id LOOP
      FOR ser IN SELECT ws.id FROM public.warehouse_serials ws
                  WHERE ws.item_id = ln.item_id AND ws.serial_no = ANY (ln.serials) LOOP
        IF m.kind = 'issue' THEN
          PERFORM public.asset_upsert_from_serial(ser.id, m.site_id, 'warehouse_issue', 'planned');
        ELSIF m.kind = 'receipt' THEN
          PERFORM public.asset_upsert_from_serial(ser.id, NULL, 'receipt', 'stored');
        ELSIF m.kind = 'return' THEN
          UPDATE public.asset_lifecycle SET status = 'stored', custody = 'warehouse',
            site_id = NULL, site_ref = NULL, project_id = NULL,
            version = version + 1, updated_at = now()
           WHERE warehouse_serial_id = ser.id AND removed_at IS NULL
             AND status NOT IN ('retired','disposed');
        ELSIF m.kind = 'quarantine_exit' THEN
          UPDATE public.asset_lifecycle SET
            status = CASE WHEN m.exit_kind = 'written_off' THEN 'disposed' ELSE 'retired' END,
            retired_at = coalesce(retired_at, current_date),
            site_id = NULL, site_ref = NULL, project_id = NULL,
            version = version + 1, updated_at = now()
           WHERE warehouse_serial_id = ser.id AND removed_at IS NULL;
        END IF;
      END LOOP;
    END LOOP;

  ELSIF NEW.register_key = 'as_built' AND NEW.site_id IS NOT NULL THEN
    FOR ser IN SELECT ws.id FROM public.warehouse_serials ws WHERE ws.site_id = NEW.site_id LOOP
      PERFORM public.asset_upsert_from_serial(ser.id, NEW.site_id, 'as_built', 'in_service',
        jsonb_build_object('installed_date',
          coalesce(nullif(NEW.data ->> 'as_built_date', ''), current_date::text)));
    END LOOP;
    FOR ln IN SELECT abi.warehouse_item_id, (NEW.data ->> ('q_' || lower(abi.code)))::numeric AS qty
                FROM public.as_built_items abi
               WHERE abi.warehouse_item_id IS NOT NULL AND abi.is_active
                 AND coalesce(NEW.data ->> ('q_' || lower(abi.code)), '') ~ '^[0-9]+(\.[0-9]+)?$' LOOP
      PERFORM public.asset_upsert_bulk(ln.warehouse_item_id, NEW.site_id, ln.qty, 'as_built');
    END LOOP;

  ELSIF NEW.register_key = 'readiness_handover' AND NEW.site_id IS NOT NULL THEN
    dlp := coalesce((public.asset_settings('assets.auto_create') ->> 'dlp_months')::int, 12);
    pac := coalesce(nullif(NEW.data ->> 'om_acceptance_date', '')::date,
                    nullif(NEW.data ->> 'hoto_package_actual_date', '')::date, current_date);
    FOR ser IN SELECT ws.id FROM public.warehouse_serials ws WHERE ws.site_id = NEW.site_id LOOP
      PERFORM public.asset_upsert_from_serial(ser.id, NEW.site_id, 'handover', 'in_service',
        jsonb_build_object('custody', 'om', 'installed_date', pac::text,
          'warranty_start', pac::text,
          'warranty_end', (pac + make_interval(months => dlp))::date::text));
    END LOOP;
    UPDATE public.asset_lifecycle SET custody = 'om',
      warranty_start = coalesce(warranty_start, pac),
      warranty_end = coalesce(warranty_end, (pac + make_interval(months => dlp))::date),
      version = version + 1, updated_at = now()
     WHERE site_id = NEW.site_id AND removed_at IS NULL
       AND status NOT IN ('retired','disposed');

  ELSIF NEW.register_key = 'warranty_dlp' THEN
    UPDATE public.asset_lifecycle SET
      warranty_start = coalesce(nullif(NEW.data ->> 'start_date', '')::date, warranty_start),
      warranty_end = coalesce(nullif(NEW.data ->> 'end_date', '')::date,
        CASE WHEN nullif(NEW.data ->> 'start_date', '') IS NOT NULL
                  AND coalesce(NEW.data ->> 'months', '') ~ '^[0-9]+$'
             THEN ((NEW.data ->> 'start_date')::date
                   + make_interval(months => (NEW.data ->> 'months')::int))::date END,
        warranty_end),
      custody = 'om', version = version + 1, updated_at = now()
     WHERE removed_at IS NULL
       AND ((nullif(NEW.data ->> 'serial_no', '') IS NOT NULL AND serial_no = NEW.data ->> 'serial_no')
            OR (NEW.site_id IS NOT NULL AND site_id = NEW.site_id
                AND nullif(NEW.data ->> 'serial_no', '') IS NULL));

  ELSIF NEW.register_key = 'dismantle' AND NEW.site_id IS NOT NULL THEN
    UPDATE public.asset_lifecycle SET status = 'retired',
      retired_at = coalesce(retired_at, current_date),
      site_id = NULL, site_ref = NULL, project_id = NULL,
      version = version + 1, updated_at = now()
     WHERE site_id = NEW.site_id AND removed_at IS NULL
       AND status NOT IN ('retired','disposed');
  END IF;
  RETURN NULL;
END $$;

DROP TRIGGER IF EXISTS zzz_asset_register_event ON public.register_records;
CREATE TRIGGER zzz_asset_register_event
  AFTER UPDATE OF state ON public.register_records
  FOR EACH ROW WHEN (NEW.state = 'approved' AND OLD.state IS DISTINCT FROM NEW.state
                     AND NEW.register_key IN ('warehouse','as_built','readiness_handover','warranty_dlp','dismantle'))
  EXECUTE FUNCTION public.asset_register_event();

-- ---------------------------------------------------------------------------
-- 8. REL-16: PM templates, plans, commissioning, completion, meter readings.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.asset_pm_gate(p_action text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.asset_gate(p_action);
  IF NOT coalesce((public.asset_settings('assets.pm') ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('not_found'); END IF;
END $$;

-- Commissioning: copy the asset-class templates (and a named template from
-- the auto-create rule) into asset plans. Idempotent per template+asset.
CREATE OR REPLACE FUNCTION public.asset_pm_commission(p_asset_id uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a public.asset_lifecycle%ROWTYPE; t record; n int := 0;
BEGIN
  IF NOT coalesce((public.asset_settings('assets.pm') ->> 'enabled')::boolean, false) THEN
    RETURN 0; END IF;
  SELECT * INTO a FROM public.asset_lifecycle WHERE id = p_asset_id AND removed_at IS NULL;
  IF NOT FOUND THEN RETURN 0; END IF;
  FOR t IN SELECT * FROM public.om_pm_plans p
            WHERE p.is_template AND p.removed_at IS NULL AND p.status = 'active'
              AND ((a.asset_class IS NOT NULL AND p.asset_class = a.asset_class)
                   OR p.code = a.custom ->> 'pm_template_code')
              AND NOT EXISTS (SELECT 1 FROM public.om_pm_plans x
                               WHERE x.asset_id = a.id AND x.template_id = p.id
                                 AND x.removed_at IS NULL) LOOP
    INSERT INTO public.om_pm_plans (
      code, title_en, title_ar, site_id, asset_id, asset_class, is_template,
      template_id, trigger_kind, interval_days, meter_metric, meter_threshold,
      schedule_mode, next_due_at, status, created_by, updated_by)
    VALUES (
      left(t.code || '-' || a.code, 64), t.title_en, t.title_ar, a.site_id, a.id,
      a.asset_class, false, t.id, t.trigger_kind, t.interval_days, t.meter_metric,
      t.meter_threshold, t.schedule_mode,
      CASE WHEN t.trigger_kind = 'calendar' AND t.interval_days IS NOT NULL
           THEN current_date + t.interval_days END,
      'active', public.app_actor(), public.app_actor())
    ON CONFLICT (code) WHERE removed_at IS NULL DO NOTHING;
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION public.asset_pm_plans_json(p_asset_id uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.asset_pm_gate('view');
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(to_jsonb(p) || jsonb_build_object(
             'asset_code', a.code, 'due', (p.next_due_at IS NOT NULL AND p.next_due_at <= current_date))
           ORDER BY p.is_template DESC, p.next_due_at NULLS LAST, p.code)
      FROM public.om_pm_plans p
      LEFT JOIN public.asset_lifecycle a ON a.id = p.asset_id
     WHERE p.removed_at IS NULL
       AND (p_asset_id IS NULL OR p.asset_id = p_asset_id OR p.is_template)
       AND (p.is_template OR a.id IS NULL OR public.asset_visible(a.site_id, a.project_id))), '[]'::jsonb));
END $$;

-- Create or edit a template or a plan. Editing an existing plan may change
-- its site and due date (REL-16 fix 6); null fields are unchanged.
CREATE OR REPLACE FUNCTION public.asset_pm_plan_save_json(p_body jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); p public.om_pm_plans%ROWTYPE; nid uuid;
        creating boolean := nullif(p_body ->> 'id', '') IS NULL;
BEGIN
  PERFORM public.asset_pm_gate(CASE WHEN creating THEN 'create' ELSE 'edit' END);
  PERFORM public.calc_require_reason(p_reason);
  IF creating AND (coalesce(btrim(p_body ->> 'code'), '') = ''
                   OR coalesce(btrim(p_body ->> 'title_en'), '') = '') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/code', 'required', 'A code and an English title are required.')));
  END IF;
  IF coalesce(p_body ->> 'trigger_kind', 'calendar') NOT IN ('calendar','meter') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/trigger_kind', 'invalid', 'calendar or meter.')));
  END IF;
  IF creating THEN
    INSERT INTO public.om_pm_plans (
      code, title_en, title_ar, site_id, region_id, asset_id, asset_class,
      is_template, template_id, trigger_kind, interval_days, meter_metric,
      meter_threshold, schedule_mode, next_due_at, status, created_by, updated_by)
    VALUES (
      btrim(p_body ->> 'code'), btrim(p_body ->> 'title_en'),
      nullif(p_body ->> 'title_ar', ''), nullif(p_body ->> 'site_id', '')::uuid,
      nullif(p_body ->> 'region_id', '')::int,
      nullif(p_body ->> 'asset_id', '')::uuid, nullif(p_body ->> 'asset_class', ''),
      coalesce((p_body ->> 'is_template')::boolean, false),
      nullif(p_body ->> 'template_id', '')::uuid,
      coalesce(nullif(p_body ->> 'trigger_kind', ''), 'calendar'),
      nullif(p_body ->> 'interval_days', '')::int,
      nullif(p_body ->> 'meter_metric', ''),
      nullif(p_body ->> 'meter_threshold', '')::numeric,
      coalesce(nullif(p_body ->> 'schedule_mode', ''),
               public.asset_settings('assets.pm') ->> 'next_due_mode', 'completion'),
      coalesce(nullif(p_body ->> 'next_due_at', '')::date,
        CASE WHEN coalesce(p_body ->> 'trigger_kind', 'calendar') = 'calendar'
                  AND nullif(p_body ->> 'interval_days', '') IS NOT NULL
             THEN current_date + (p_body ->> 'interval_days')::int END),
      coalesce(nullif(p_body ->> 'status', ''), 'active'), actor, actor)
    RETURNING id INTO nid;
  ELSE
    SELECT * INTO p FROM public.om_pm_plans
     WHERE id = (p_body ->> 'id')::uuid AND removed_at IS NULL FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF nullif(p_body ->> 'version', '') IS NOT NULL
       AND (p_body ->> 'version')::int <> p.version THEN
      PERFORM public.wf_err('precondition_failed'); END IF;
    UPDATE public.om_pm_plans SET
      title_en = coalesce(nullif(btrim(p_body ->> 'title_en'), ''), title_en),
      title_ar = coalesce(nullif(p_body ->> 'title_ar', ''), title_ar),
      site_id = coalesce(nullif(p_body ->> 'site_id', '')::uuid, site_id),
      region_id = coalesce(nullif(p_body ->> 'region_id', '')::int, region_id),
      asset_id = coalesce(nullif(p_body ->> 'asset_id', '')::uuid, asset_id),
      asset_class = coalesce(nullif(p_body ->> 'asset_class', ''), asset_class),
      trigger_kind = coalesce(nullif(p_body ->> 'trigger_kind', ''), trigger_kind),
      interval_days = coalesce(nullif(p_body ->> 'interval_days', '')::int, interval_days),
      meter_metric = coalesce(nullif(p_body ->> 'meter_metric', ''), meter_metric),
      meter_threshold = coalesce(nullif(p_body ->> 'meter_threshold', '')::numeric, meter_threshold),
      schedule_mode = coalesce(nullif(p_body ->> 'schedule_mode', ''), schedule_mode),
      next_due_at = coalesce(nullif(p_body ->> 'next_due_at', '')::date, next_due_at),
      status = coalesce(nullif(p_body ->> 'status', ''), status),
      version = version + 1, updated_by = actor, updated_at = now()
    WHERE id = p.id RETURNING id INTO nid;
  END IF;
  PERFORM public.log_audit_write('asset_pm_plan_save', 'om_pm_plan', nid::text, NULL,
    jsonb_build_object('code', coalesce(p_body ->> 'code', p.code)), btrim(p_reason));
  RETURN (SELECT to_jsonb(x) FROM public.om_pm_plans x WHERE x.id = nid);
END $$;

-- Completing a PM updates the asset (last maintenance, condition) and moves
-- next_due_at by the plan schedule mode (completion date or fixed cadence).
CREATE OR REPLACE FUNCTION public.asset_pm_complete_json(
  p_plan_id uuid, p_body jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); p public.om_pm_plans%ROWTYPE;
        done_on date := coalesce(nullif(p_body ->> 'done_on', '')::date, current_date);
        mode text; nxt date;
BEGIN
  PERFORM public.asset_pm_gate('edit');
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO p FROM public.om_pm_plans
   WHERE id = p_plan_id AND removed_at IS NULL AND NOT is_template FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  mode := coalesce(nullif(p_body ->> 'schedule_mode', ''), p.schedule_mode,
                   public.asset_settings('assets.pm') ->> 'next_due_mode', 'completion');
  nxt := CASE
    WHEN p.trigger_kind = 'meter' THEN NULL
    WHEN p.interval_days IS NULL THEN NULL
    WHEN mode = 'fixed' AND p.next_due_at IS NOT NULL THEN
      p.next_due_at + p.interval_days * greatest(1,
        ceil(greatest(0, done_on - p.next_due_at)::numeric / p.interval_days)::int)
    ELSE done_on + p.interval_days END;
  UPDATE public.om_pm_plans SET last_done_at = done_on, next_due_at = nxt,
    meter_last_value = coalesce(nullif(p_body ->> 'meter_value', '')::numeric, meter_last_value),
    schedule_mode = mode, version = version + 1, updated_by = actor, updated_at = now()
  WHERE id = p.id;
  IF p.asset_id IS NOT NULL THEN
    UPDATE public.asset_lifecycle SET
      last_maintenance_date = done_on,
      condition = coalesce(nullif(p_body ->> 'condition', ''), condition),
      status = CASE WHEN status = 'under_maintenance' THEN 'in_service' ELSE status END,
      version = version + 1, updated_by = actor, updated_at = now()
    WHERE id = p.asset_id;
    PERFORM public.asset_event_write(p.asset_id, 'pm_completed', NULL, NULL,
      jsonb_build_object('plan_code', p.code, 'done_on', done_on, 'next_due_at', nxt), p_reason);
  END IF;
  PERFORM public.log_audit_write('asset_pm_complete', 'om_pm_plan', p.id::text, NULL,
    jsonb_build_object('done_on', done_on, 'next_due_at', nxt), btrim(p_reason));
  RETURN (SELECT to_jsonb(x) FROM public.om_pm_plans x WHERE x.id = p.id);
END $$;

-- A meter reading: stored, and every meter plan of the asset whose
-- threshold the reading reaches becomes due now.
CREATE OR REPLACE FUNCTION public.asset_meter_reading_json(
  p_asset_id uuid, p_metric text, p_value numeric, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a public.asset_lifecycle%ROWTYPE; due int;
BEGIN
  PERFORM public.asset_pm_gate('edit');
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO a FROM public.asset_lifecycle WHERE id = p_asset_id AND removed_at IS NULL;
  IF NOT FOUND OR NOT public.asset_visible(a.site_id, a.project_id) THEN
    PERFORM public.wf_err('not_found'); END IF;
  INSERT INTO public.asset_meter_readings (asset_id, metric, value, source, created_by)
  VALUES (p_asset_id, btrim(p_metric), p_value, 'manual', public.app_actor());
  UPDATE public.om_pm_plans SET next_due_at = current_date, meter_last_value = p_value,
    version = version + 1, updated_at = now()
   WHERE asset_id = p_asset_id AND removed_at IS NULL AND status = 'active'
     AND trigger_kind = 'meter' AND meter_metric = btrim(p_metric)
     AND meter_threshold IS NOT NULL AND p_value >= meter_threshold;
  GET DIAGNOSTICS due = ROW_COUNT;
  PERFORM public.asset_event_write(p_asset_id, 'meter_reading', NULL, NULL,
    jsonb_build_object('metric', p_metric, 'value', p_value, 'plans_due', due), p_reason);
  RETURN jsonb_build_object('asset_id', p_asset_id, 'metric', p_metric,
                            'value', p_value, 'plans_due', due);
END $$;

-- ---------------------------------------------------------------------------
-- 9. REL-24: decommission / disposal / refresh.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.asset_disposal_gate(p_action text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.asset_gate(p_action);
  IF NOT coalesce((public.asset_settings('assets.decommission') ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('not_found'); END IF;
END $$;

-- Candidate score: age past the minimum, poor/failed condition, warranty
-- ended, repeated corrective work orders, repair cost against replacement.
CREATE OR REPLACE FUNCTION public.asset_disposal_candidate(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a public.asset_lifecycle%ROWTYPE; st jsonb := public.asset_settings('assets.decommission');
        age_years numeric; failures int; repair numeric; ratio numeric; reasons text[] := '{}';
BEGIN
  SELECT * INTO a FROM public.asset_lifecycle WHERE id = p_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('candidate', false, 'reasons', '[]'::jsonb); END IF;
  age_years := CASE WHEN coalesce(a.commissioned_at, a.installed_date) IS NOT NULL
    THEN round((current_date - coalesce(a.commissioned_at, a.installed_date)) / 365.25, 2) END;
  SELECT count(*) INTO failures FROM public.register_records r
   WHERE r.register_key = 'corrective_work_orders' AND r.is_current
     AND (r.data ->> 'asset_id' = a.id::text OR r.data ->> 'asset_ref' = a.code);
  repair := coalesce(nullif(a.custom ->> 'repair_cost_total', '')::numeric, 0);
  ratio := CASE WHEN a.purchase_cost IS NOT NULL AND a.purchase_cost > 0
                THEN round(repair / a.purchase_cost, 3) END;
  IF age_years IS NOT NULL AND age_years >= coalesce((st ->> 'min_age_years')::numeric, 10)
    THEN reasons := reasons || 'age'; END IF;
  IF a.condition IN ('poor','failed') THEN reasons := reasons || 'condition'; END IF;
  IF a.warranty_end IS NOT NULL AND a.warranty_end < current_date
    THEN reasons := reasons || 'warranty_ended'; END IF;
  IF failures >= 3 THEN reasons := reasons || 'repeated_failures'; END IF;
  IF ratio IS NOT NULL AND ratio >= coalesce((st ->> 'cost_ratio')::numeric, 0.6)
    THEN reasons := reasons || 'repair_cost'; END IF;
  IF a.replacement_due IS NOT NULL AND a.replacement_due <= current_date
    THEN reasons := reasons || 'replacement_due'; END IF;
  RETURN jsonb_build_object('age_years', age_years, 'condition', a.condition,
    'warranty_end', a.warranty_end, 'failures', failures,
    'repair_cost_total', repair, 'repair_cost_ratio', ratio,
    'reasons', to_jsonb(reasons), 'candidate', cardinality(reasons) > 0);
END $$;

CREATE OR REPLACE FUNCTION public.asset_disposal_steering(p_request uuid) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE st jsonb := public.asset_settings('assets.decommission');
        d public.asset_disposal_requests%ROWTYPE; a public.asset_lifecycle%ROWTYPE; sid uuid;
BEGIN
  IF to_regclass('public.steering_submissions') IS NULL
     OR nullif(st ->> 'committee_id', '') IS NULL
     OR nullif(st ->> 'presenter_id', '') IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.steering_committees c
                     WHERE c.id = (st ->> 'committee_id')::uuid)
     OR NOT EXISTS (SELECT 1 FROM public.users u
                     WHERE u.id = (st ->> 'presenter_id')::uuid) THEN
    RETURN NULL; END IF;
  SELECT * INTO d FROM public.asset_disposal_requests WHERE id = p_request;
  SELECT * INTO a FROM public.asset_lifecycle WHERE id = d.asset_id;
  INSERT INTO public.steering_submissions (
    committee_id, kind, title, summary, presenter_id, site_id, project_id,
    amount, currency, recommendation, stage)
  VALUES (
    (st ->> 'committee_id')::uuid, 'change',
    'Decommission asset ' || a.code,
    'Disposal request ' || d.code || ' for asset ' || a.code || ' (' || a.title_en || '). ' || d.reason,
    (st ->> 'presenter_id')::uuid, a.site_id, a.project_id,
    a.purchase_cost, a.currency,
    'Approve decommission, dismantle and warehouse return for asset ' || a.code || '.',
    'pmo_review')
  RETURNING id INTO sid;
  UPDATE public.asset_disposal_requests SET steering_submission_id = sid,
    version = version + 1, updated_at = now() WHERE id = d.id;
  RETURN sid;
END $$;

CREATE OR REPLACE FUNCTION public.asset_disposal_propose_json(
  p_asset_id uuid, p_body jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a public.asset_lifecycle%ROWTYPE; nid uuid; code text;
BEGIN
  PERFORM public.asset_disposal_gate('create');
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO a FROM public.asset_lifecycle WHERE id = p_asset_id AND removed_at IS NULL;
  IF NOT FOUND OR NOT public.asset_visible(a.site_id, a.project_id) THEN
    PERFORM public.wf_err('not_found'); END IF;
  IF a.status IN ('retired','disposed') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/asset_id', 'invalid', 'The asset is already retired or disposed.')));
  END IF;
  code := coalesce(nullif(btrim(p_body ->> 'code'), ''),
                   'DSP-' || a.code || '-' || to_char(current_date, 'YYYYMMDD'));
  INSERT INTO public.asset_disposal_requests (
    code, asset_id, reason, method, candidate_score, proposed_by)
  VALUES (left(code, 64), a.id, btrim(p_reason),
          nullif(p_body ->> 'method', ''), public.asset_disposal_candidate(a.id),
          public.app_actor())
  RETURNING id INTO nid;
  PERFORM public.asset_disposal_steering(nid);
  PERFORM public.asset_event_write(a.id, 'disposal', a.status, a.status,
    jsonb_build_object('request', code, 'state', 'proposed'), p_reason);
  PERFORM public.log_audit_write('asset_disposal_propose', 'asset', a.id::text, NULL,
    jsonb_build_object('request_id', nid, 'code', code), btrim(p_reason));
  RETURN (SELECT to_jsonb(x) FROM public.asset_disposal_requests x WHERE x.id = nid);
END $$;

CREATE OR REPLACE FUNCTION public.asset_disposal_list_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.asset_disposal_gate('view');
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(to_jsonb(d) || jsonb_build_object('asset_code', a.code,
             'asset_title', a.title_en, 'asset_status', a.status)
           ORDER BY d.proposed_at DESC)
      FROM public.asset_disposal_requests d
      JOIN public.asset_lifecycle a ON a.id = d.asset_id
     WHERE d.removed_at IS NULL AND public.asset_visible(a.site_id, a.project_id)), '[]'::jsonb),
    'candidates', coalesce((
    SELECT jsonb_agg(public.asset_row_json(a.id)
             || jsonb_build_object('candidate_score', public.asset_disposal_candidate(a.id))
           ORDER BY a.code)
      FROM public.asset_lifecycle a
     WHERE a.removed_at IS NULL AND a.status NOT IN ('retired','disposed')
       AND public.asset_visible(a.site_id, a.project_id)
       AND (public.asset_disposal_candidate(a.id) ->> 'candidate')::boolean
       AND NOT EXISTS (SELECT 1 FROM public.asset_disposal_requests d
                        WHERE d.asset_id = a.id AND d.removed_at IS NULL
                          AND d.state IN ('proposed','approved','dismantling'))), '[]'::jsonb));
END $$;

-- Decide: approve creates the dismantle register record and the warehouse
-- return document (both linked); close disposes the asset with method,
-- certificate and proceeds and releases its PM plans and permits.
CREATE OR REPLACE FUNCTION public.asset_disposal_decide_json(
  p_id uuid, p_action text, p_body jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); d public.asset_disposal_requests%ROWTYPE;
        a public.asset_lifecycle%ROWTYPE; dismantle_id uuid; return_id uuid;
        entity uuid; region int; levels int;
BEGIN
  PERFORM public.asset_disposal_gate('approve');
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO d FROM public.asset_disposal_requests
   WHERE id = p_id AND removed_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT * INTO a FROM public.asset_lifecycle WHERE id = d.asset_id;
  IF NOT public.asset_visible(a.site_id, a.project_id) THEN
    PERFORM public.wf_err('not_found'); END IF;

  IF p_action = 'reject' THEN
    IF d.state <> 'proposed' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/action', 'invalid_transition', 'Only a proposed request can be rejected.')));
    END IF;
    UPDATE public.asset_disposal_requests SET state = 'rejected', approved_by = actor,
      decided_at = now(), version = version + 1, updated_at = now() WHERE id = d.id;

  ELSIF p_action = 'approve' THEN
    IF d.state <> 'proposed' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/action', 'invalid_transition', 'Only a proposed request can be approved.')));
    END IF;
    SELECT s.region_id INTO region FROM public.sites s WHERE s.id = a.site_id;
    -- Dismantle register record for the asset's site (reused when the site
    -- already has its part record; the unique index is the race backstop).
    IF a.site_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM public.register_definitions WHERE register_key = 'dismantle') THEN
      SELECT r.id INTO dismantle_id FROM public.register_records r
       WHERE r.register_key = 'dismantle' AND r.site_id = a.site_id
         AND r.record_type = 'te' AND r.version_no = 1 AND r.state <> 'voided' LIMIT 1;
      IF dismantle_id IS NULL THEN
        SELECT coalesce(approval_levels, 1) INTO levels FROM public.register_definitions
         WHERE register_key = 'dismantle';
        INSERT INTO public.register_records (
          entity_id, register_key, record_type, site_id, region_id, is_global, is_current,
          levels_required, data, custom, created_by)
        VALUES (gen_random_uuid(), 'dismantle', 'te', a.site_id, region, false, true,
          coalesce(levels, 1),
          jsonb_build_object('rfd_date', current_date::text,
            'rfd_document_ref', d.code, 'dismantle_reason', 'Other',
            'asset_id', a.id::text, 'asset_code', a.code),
          '{}'::jsonb, actor)
        RETURNING id INTO dismantle_id;
      END IF;
    END IF;
    -- Warehouse return document for a serialised / itemised asset: a pending
    -- return movement whose approval posts through wh_on_state as usual.
    IF a.item_id IS NOT NULL AND a.site_id IS NOT NULL
       AND EXISTS (SELECT 1 FROM public.register_definitions WHERE register_key = 'warehouse') THEN
      entity := gen_random_uuid();
      SELECT coalesce(approval_levels, 1) INTO levels FROM public.register_definitions
       WHERE register_key = 'warehouse';
      INSERT INTO public.register_records (
        entity_id, register_key, record_type, site_id, region_id, is_global, is_current,
        levels_required, data, custom, created_by)
      VALUES (entity, 'warehouse', 'te_rn', a.site_id, region, false, true,
        coalesce(levels, 1),
        jsonb_build_object('doc_date', current_date::text, 'reason', 'Dismantle',
          'asset_id', a.id::text, 'asset_code', a.code, 'disposal_request', d.code),
        '{}'::jsonb, actor)
      RETURNING id INTO return_id;
      INSERT INTO public.wh_movements (
        entity_id, record_id, record_type, kind, site_id, region_id, is_global, created_by)
      SELECT entity, return_id, 'te_rn', 'return', a.site_id, region, false, actor
      RETURNING id INTO entity;
      INSERT INTO public.wh_movement_lines (movement_id, item_id, qty, condition, serials)
      VALUES (entity, a.item_id, greatest(a.quantity, 1), 'Faulty',
              CASE WHEN a.serial_no IS NOT NULL THEN ARRAY[a.serial_no] ELSE ARRAY[]::text[] END);
    END IF;
    UPDATE public.asset_disposal_requests SET state = 'dismantling',
      approved_by = actor, decided_at = now(),
      method = coalesce(nullif(p_body ->> 'method', ''), method),
      dismantle_record_id = dismantle_id, warehouse_return_record_id = return_id,
      version = version + 1, updated_at = now() WHERE id = d.id;
    UPDATE public.asset_lifecycle SET status = 'retired',
      retired_at = coalesce(retired_at, current_date),
      version = version + 1, updated_by = actor, updated_at = now() WHERE id = a.id;

  ELSIF p_action = 'close' THEN
    IF d.state NOT IN ('approved','dismantling') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/action', 'invalid_transition', 'Only an approved or dismantling request can close.')));
    END IF;
    UPDATE public.asset_disposal_requests SET state = 'disposed', closed_at = now(),
      method = coalesce(nullif(p_body ->> 'method', ''), method),
      certificate_ref = coalesce(nullif(p_body ->> 'certificate_ref', ''), certificate_ref),
      proceeds = coalesce(nullif(p_body ->> 'proceeds', '')::numeric, proceeds),
      currency = coalesce(nullif(p_body ->> 'currency', ''), currency),
      version = version + 1, updated_at = now() WHERE id = d.id;
    UPDATE public.asset_lifecycle SET status = 'disposed',
      retired_at = coalesce(retired_at, current_date),
      disposal_method = coalesce(nullif(p_body ->> 'method', ''), disposal_method),
      site_id = NULL, site_ref = NULL, project_id = NULL, custody = NULL,
      version = version + 1, updated_by = actor, updated_at = now() WHERE id = a.id;
    -- Release PM plans and permits tied to the asset.
    UPDATE public.om_pm_plans SET status = 'cancelled', next_due_at = NULL,
      version = version + 1, updated_at = now()
     WHERE asset_id = a.id AND removed_at IS NULL AND status = 'active';
    UPDATE public.register_records SET
      data = data || jsonb_build_object('asset_released', true,
                                        'asset_released_at', current_date::text)
     WHERE register_key = 'permits_hse' AND is_current AND data ->> 'asset_id' = a.id::text;
  ELSE
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/action', 'invalid', 'approve, reject or close.')));
  END IF;

  PERFORM public.asset_event_write(a.id, 'disposal', a.status,
    (SELECT status FROM public.asset_lifecycle WHERE id = a.id),
    jsonb_build_object('request', d.code, 'action', p_action), p_reason);
  PERFORM public.log_audit_write('asset_disposal_' || p_action, 'asset', a.id::text, NULL,
    jsonb_build_object('request_id', d.id, 'code', d.code), btrim(p_reason));
  RETURN (SELECT to_jsonb(x) FROM public.asset_disposal_requests x WHERE x.id = d.id);
END $$;

-- Nightly candidates (job asset_decommission, seeded OFF): one proposed
-- request per candidate asset, steering submission when configured.
CREATE OR REPLACE FUNCTION public.asset_decommission_tick() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a record; n int := 0; nid uuid;
BEGIN
  IF NOT coalesce((public.asset_settings('assets.decommission') ->> 'enabled')::boolean, false)
     OR NOT coalesce((public.asset_settings('assets.register') ->> 'enabled')::boolean, false) THEN
    RETURN 0; END IF;
  FOR a IN SELECT * FROM public.asset_lifecycle x
            WHERE x.removed_at IS NULL AND x.status NOT IN ('retired','disposed')
              AND (public.asset_disposal_candidate(x.id) ->> 'candidate')::boolean
              AND NOT EXISTS (SELECT 1 FROM public.asset_disposal_requests d
                               WHERE d.asset_id = x.id AND d.removed_at IS NULL
                                 AND d.state IN ('proposed','approved','dismantling')) LOOP
    INSERT INTO public.asset_disposal_requests (
      code, asset_id, reason, candidate_score, proposed_by)
    VALUES (left('DSP-' || a.code || '-' || to_char(current_date, 'YYYYMMDD'), 64),
            a.id, 'Nightly decommission candidate: '
                  || coalesce((public.asset_disposal_candidate(a.id) -> 'reasons')::text, '[]'),
            public.asset_disposal_candidate(a.id), NULL)
    ON CONFLICT (code) WHERE removed_at IS NULL DO NOTHING
    RETURNING id INTO nid;
    IF nid IS NOT NULL THEN
      PERFORM public.asset_disposal_steering(nid);
      n := n + 1;
    END IF;
  END LOOP;
  RETURN n;
END $$;

-- ---------------------------------------------------------------------------
-- 10. Grants and ownership: doors only, owner sham_definer when present.
-- ---------------------------------------------------------------------------
DO $$ DECLARE f text; BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON
      public.asset_lifecycle, public.asset_events, public.om_pm_plans,
      public.asset_meter_readings, public.asset_disposal_requests TO sham_definer;
    GRANT SELECT ON public.sites, public.warehouse_items, public.warehouse_serials,
      public.as_built_items, public.register_definitions TO sham_definer;
    GRANT SELECT, INSERT, UPDATE ON public.register_records, public.wh_movements,
      public.wh_movement_lines TO sham_definer;
    GRANT SELECT, INSERT, UPDATE ON public.settings TO sham_definer;
    IF to_regclass('public.steering_submissions') IS NOT NULL THEN
      GRANT SELECT, INSERT, UPDATE ON public.steering_submissions TO sham_definer;
    END IF;
  END IF;
  FOREACH f IN ARRAY ARRAY[
    'asset_settings(text)', 'assets_settings_state()',
    'asset_gate(text)', 'asset_visible(uuid,uuid)',
    'asset_row_json(uuid)',
    'asset_event_write(uuid,text,text,text,jsonb,text)',
    'asset_list_json(jsonb)', 'asset_get_json(uuid)',
    'asset_save_json(jsonb,text)', 'asset_transition_allowed(text,text)',
    'asset_transition_json(uuid,text,text,jsonb)', 'asset_tree_json(uuid)',
    'asset_history_json(uuid)', 'asset_import_json(jsonb,text)',
    'asset_export_json(jsonb)', 'asset_auto_rule(text)',
    'asset_upsert_from_serial(uuid,uuid,text,text,jsonb)',
    'asset_upsert_bulk(uuid,uuid,numeric,text)', 'asset_reconcile_json()',
    'asset_register_event()', 'asset_pm_gate(text)',
    'asset_pm_commission(uuid)', 'asset_pm_plans_json(uuid)',
    'asset_pm_plan_save_json(jsonb,text)',
    'asset_pm_complete_json(uuid,jsonb,text)',
    'asset_meter_reading_json(uuid,text,numeric,text)',
    'asset_disposal_gate(text)',
    'asset_disposal_candidate(uuid)',
    'asset_disposal_steering(uuid)',
    'asset_disposal_propose_json(uuid,jsonb,text)',
    'asset_disposal_list_json()',
    'asset_disposal_decide_json(uuid,text,jsonb,text)',
    'asset_decommission_tick()'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
  END LOOP;
  -- The API role executes the doors; the internal helpers stay definer-only.
  FOREACH f IN ARRAY ARRAY[
    'assets_settings_state()', 'asset_list_json(jsonb)', 'asset_get_json(uuid)', 'asset_save_json(jsonb,text)',
    'asset_transition_json(uuid,text,text,jsonb)', 'asset_tree_json(uuid)',
    'asset_history_json(uuid)', 'asset_import_json(jsonb,text)',
    'asset_export_json(jsonb)', 'asset_reconcile_json()',
    'asset_pm_plans_json(uuid)', 'asset_pm_plan_save_json(jsonb,text)',
    'asset_pm_complete_json(uuid,jsonb,text)',
    'asset_meter_reading_json(uuid,text,numeric,text)',
    'asset_disposal_propose_json(uuid,jsonb,text)', 'asset_disposal_list_json()',
    'asset_disposal_decide_json(uuid,text,jsonb,text)',
    'asset_decommission_tick()'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON public.asset_events, public.om_pm_plans,
      public.asset_meter_readings, public.asset_disposal_requests FROM sham_app, pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_reset_owner') THEN
    GRANT SELECT, DELETE ON public.asset_events, public.om_pm_plans,
      public.asset_meter_readings, public.asset_disposal_requests TO sham_reset_owner;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('asset_register_applied', 'workflow', NULL,
  jsonb_build_object('migration', 999611,
    'note', 'Asset register, automatic creation, asset PM and decommission disposal. All switches off by default.'),
  'Asset register (migration 999611): REL-14, REL-15, REL-16 and REL-24 over asset_lifecycle, off by default.');

-- data_reset classification (union repair): every table this carrier creates
-- has a decision in data_reset_plan() and docs/ops/data-reset.md, patched in
-- place (0361/99965 pattern), never redefined from an old base. Delete tables
-- take the first places in data_reset_core's delete order (children first).
DO $$
DECLARE def text; t text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''asset_events''' IN def) = 0 THEN
    IF position('(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: site_weather anchor was not found'; END IF;
    def := replace(def, '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),', '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''asset_events'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''asset_events''' IN def) = 0 THEN
    IF position('''task_delay_periods''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: task_delay_periods anchor was not found'; END IF;
    def := replace(def, '''task_delay_periods''', '''asset_events'', ''task_delay_periods''');
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''om_pm_plans''' IN def) = 0 THEN
    IF position('(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: site_weather anchor was not found'; END IF;
    def := replace(def, '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),', '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''om_pm_plans'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''om_pm_plans''' IN def) = 0 THEN
    IF position('''task_delay_periods''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: task_delay_periods anchor was not found'; END IF;
    def := replace(def, '''task_delay_periods''', '''om_pm_plans'', ''task_delay_periods''');
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''asset_meter_readings''' IN def) = 0 THEN
    IF position('(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: site_weather anchor was not found'; END IF;
    def := replace(def, '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),', '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''asset_meter_readings'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''asset_meter_readings''' IN def) = 0 THEN
    IF position('''task_delay_periods''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: task_delay_periods anchor was not found'; END IF;
    def := replace(def, '''task_delay_periods''', '''asset_meter_readings'', ''task_delay_periods''');
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''asset_disposal_requests''' IN def) = 0 THEN
    IF position('(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: site_weather anchor was not found'; END IF;
    def := replace(def, '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),', '(''site_weather'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''asset_disposal_requests'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.data_reset_core(boolean,text,jsonb,uuid,uuid,text[],uuid[])'::regprocedure);
  IF position('''asset_disposal_requests''' IN def) = 0 THEN
    IF position('''task_delay_periods''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_core: task_delay_periods anchor was not found'; END IF;
    def := replace(def, '''task_delay_periods''', '''asset_disposal_requests'', ''task_delay_periods''');
    EXECUTE def;
  END IF;
END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, DELETE ON public.asset_events TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, DELETE ON public.om_pm_plans TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, DELETE ON public.asset_meter_readings TO sham_reset_owner'; END IF; END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, DELETE ON public.asset_disposal_requests TO sham_reset_owner'; END IF; END $$;

-- Project isolation (9432 pattern): site-bound tables follow their site.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['asset_lifecycle','om_pm_plans'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                        AND tablename = t AND policyname = 'project_isolation') THEN
      EXECUTE format('CREATE POLICY project_isolation ON public.%I AS RESTRICTIVE FOR ALL '
        || 'TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner '
        || 'USING (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() '
        || 'OR site_id IS NULL OR public.app_site_project_visible(site_id)) '
        || 'WITH CHECK (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() '
        || 'OR site_id IS NULL OR public.app_site_project_visible(site_id))', t);
    END IF;
  END LOOP;
END $$;
