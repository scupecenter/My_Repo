-- 202701021350_om_permits_ptw_windows: items 43 (lease/permit obligations),
-- 49 (PTW/LOTO) and 50 (maintenance windows / change freeze), carrier #4463.
-- Existing registers only: pmo_contracts, sites, projects, permits_hse and
-- corrective_work_orders register_records, asset_lifecycle. No parallel
-- register/engine; automation through automation_event_outbox alone with
-- dedupe; settings_registry OFF by default; FORCE RLS door tables; real FKs
-- ON DELETE RESTRICT; no actor = no rows (om_ops_guard, 999724).
-- Mirror: db/sql/202701021350_om_permits_ptw_windows.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.om_lease_permit_obligations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  region_id int NOT NULL,
  contract_id uuid REFERENCES public.pmo_contracts(id) ON DELETE RESTRICT,
  site_id uuid NOT NULL REFERENCES public.sites(id) ON DELETE RESTRICT,
  project_id uuid REFERENCES public.projects(id) ON DELETE RESTRICT,
  permit_record_id uuid REFERENCES public.register_records(id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('lease','permit')),
  mandatory boolean NOT NULL DEFAULT true,
  valid_from date, valid_to date,
  monthly_amount numeric CHECK (monthly_amount IS NULL OR monthly_amount >= 0),
  currency text CHECK (currency IS NULL OR char_length(currency) = 3),
  status text NOT NULL DEFAULT 'active'
    CHECK (status IN ('active','renewed','expired','terminated')),
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now(),
  CHECK (valid_to IS NULL OR valid_from IS NULL OR valid_to >= valid_from)
);
CREATE INDEX IF NOT EXISTS om_lease_permit_expiry_idx
  ON public.om_lease_permit_obligations (valid_to) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS om_lease_permit_site_idx
  ON public.om_lease_permit_obligations (site_id, kind, status);

CREATE TABLE IF NOT EXISTS public.om_ptw_loto (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  region_id int NOT NULL,
  work_order_record_id uuid REFERENCES public.register_records(id) ON DELETE RESTRICT,
  site_id uuid NOT NULL REFERENCES public.sites(id) ON DELETE RESTRICT,
  asset_id uuid,
  permit_record_id uuid REFERENCES public.register_records(id) ON DELETE RESTRICT,
  requires_loto boolean NOT NULL DEFAULT false,
  ttl_expires_at timestamptz(6),
  status text NOT NULL DEFAULT 'requested'
    CHECK (status IN ('requested','approved','in_progress','closed','expired')),
  lock_owner_id uuid, lock_released_by uuid, break_glass_reason text,
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  updated_at timestamptz(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS om_ptw_site_idx ON public.om_ptw_loto (site_id, status);

CREATE TABLE IF NOT EXISTS public.om_maintenance_windows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  region_id int NOT NULL,
  scope_kind text NOT NULL
    CHECK (scope_kind IN ('system','region','site','asset_class','project')),
  scope_ref text,
  site_id uuid REFERENCES public.sites(id) ON DELETE RESTRICT,
  project_id uuid REFERENCES public.projects(id) ON DELETE RESTRICT,
  asset_class text,
  starts_at timestamptz(6) NOT NULL, ends_at timestamptz(6) NOT NULL,
  freeze_enabled boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'approved'
    CHECK (status IN ('approved','active','done','cancelled')),
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  CHECK (ends_at > starts_at),
  CHECK (scope_kind <> 'site' OR site_id IS NOT NULL),
  CHECK (scope_kind <> 'project' OR project_id IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS om_windows_time_idx
  ON public.om_maintenance_windows (starts_at, ends_at) WHERE status IN ('approved','active');

DO $$ BEGIN
  IF to_regclass('public.asset_lifecycle') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'om_ptw_asset_fk') THEN
    ALTER TABLE public.om_ptw_loto ADD CONSTRAINT om_ptw_asset_fk
      FOREIGN KEY (asset_id) REFERENCES public.asset_lifecycle(id) ON DELETE RESTRICT;
  END IF;
END $$;

INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('om.leases_permits','{"enabled":false,"alert_days":[90,60,30],"pac_hard_gate":true,"emergency_exception":"EM_P1"}'::jsonb,'Leases/permits (999752, item 43): OFF default, expiry alerts, PAC hard gate.',now()),
  ('om.ptw_loto','{"enabled":false,"loto_high_energy_only":true,"ttl_hours":12,"break_glass_maker_checker":true}'::jsonb,'PTW/LOTO (999752, item 49): OFF default, LOTO high-energy only.',now()),
  ('om.maintenance_windows','{"enabled":false,"freeze_hard_block":true,"exception":"authority_matrix","emergency_exception":"EM_P1"}'::jsonb,'Maintenance windows/Change Freeze (999752, item 50): OFF default.',now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('om.leases_permits','registers','object','{"enabled":false,"alert_days":[90,60,30],"pac_hard_gate":true,"emergency_exception":"EM_P1"}'::jsonb,'admin_save_setting','/admin/settings/registers','Leases/permits (43): OFF, expiry alerts, PAC hard gate.','om permits ptw windows (999752)',now(),ARRAY['global'],'{"required_keys":["enabled","alert_days","pac_hard_gate"]}'::jsonb,'{"control":"json","section":"registers/om-leases","label_en":"Leases and permits","label_ar":"الإيجار والتصاريح","order":753}'::jsonb,'{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,'[{"surface":"web","route":"/om/operations","en":"O&M operations board","ar":"لوحة التشغيل والصيانة"}]'::jsonb),
  ('om.ptw_loto','registers','object','{"enabled":false,"loto_high_energy_only":true,"ttl_hours":12,"break_glass_maker_checker":true}'::jsonb,'admin_save_setting','/admin/settings/registers','PTW/LOTO (49): OFF, high-energy only.','om permits ptw windows (999752)',now(),ARRAY['global'],'{"required_keys":["enabled","loto_high_energy_only","ttl_hours"]}'::jsonb,'{"control":"json","section":"registers/om-ptw","label_en":"PTW and LOTO","label_ar":"تصريح العمل والعزل","order":754}'::jsonb,'{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,'[{"surface":"web","route":"/om/operations","en":"O&M operations board","ar":"لوحة التشغيل والصيانة"}]'::jsonb),
  ('om.maintenance_windows','registers','object','{"enabled":false,"freeze_hard_block":true,"exception":"authority_matrix","emergency_exception":"EM_P1"}'::jsonb,'admin_save_setting','/admin/settings/registers','Maintenance windows/Change Freeze (50): OFF.','om permits ptw windows (999752)',now(),ARRAY['global'],'{"required_keys":["enabled","freeze_hard_block"]}'::jsonb,'{"control":"json","section":"registers/om-windows","label_en":"Maintenance windows","label_ar":"نوافذ الصيانة","order":755}'::jsonb,'{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,'[{"surface":"web","route":"/om/operations","en":"O&M operations board","ar":"لوحة التشغيل والصيانة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['om_lease_permit_obligations','om_ptw_loto','om_maintenance_windows'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                     AND tablename = t AND policyname = t || '_door') THEN
      EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO sham_definer USING (true) WITH CHECK (true)', t || '_door', t);
    END IF;
    EXECUTE format('ALTER TABLE public.%I OWNER TO sham_definer', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app, sham_app', t);
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO sham_definer', t);
  END LOOP;
END $$;

-- Item 49 guards in the database, not only the API.
CREATE OR REPLACE FUNCTION public.om_ptw_loto_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.status = 'in_progress' AND NEW.ttl_expires_at IS NOT NULL
     AND NEW.ttl_expires_at < now() THEN
    RAISE EXCEPTION 'PTW expired: cannot start work' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.status = 'closed' AND NEW.requires_loto
     AND NEW.lock_owner_id IS NOT NULL AND NEW.lock_released_by IS NULL THEN
    RAISE EXCEPTION 'LOTO lock not released: cannot close' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.lock_released_by IS NOT NULL AND NEW.lock_owner_id IS NOT NULL
     AND NEW.lock_released_by <> NEW.lock_owner_id
     AND coalesce(NEW.break_glass_reason, '') = '' THEN
    RAISE EXCEPTION 'Break-glass lock release requires reason + independent approval'
      USING ERRCODE = 'restrict_violation';
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'om_ptw_loto_guard'
                   AND tgrelid = 'public.om_ptw_loto'::regclass) THEN
    CREATE TRIGGER om_ptw_loto_guard BEFORE INSERT OR UPDATE ON public.om_ptw_loto
  FOR EACH ROW EXECUTE FUNCTION public.om_ptw_loto_guard();
  END IF;
END $$;

-- Evidence rows delete only through the audited om_permits_delete door
-- (it sets app.om_entity_delete inside the transaction); direct DELETE
-- stays refused.
CREATE OR REPLACE FUNCTION public.om_permits_no_delete() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF coalesce(current_setting('app.om_entity_delete', true), '') = '1' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'om permits/ptw/windows: % rows are evidence; delete only through the audited entity-delete door', TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'om_lease_permit_no_delete'
                   AND tgrelid = 'public.om_lease_permit_obligations'::regclass) THEN
    CREATE TRIGGER om_lease_permit_no_delete BEFORE DELETE ON public.om_lease_permit_obligations
  FOR EACH ROW EXECUTE FUNCTION public.om_permits_no_delete();
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'om_ptw_no_delete'
                   AND tgrelid = 'public.om_ptw_loto'::regclass) THEN
    CREATE TRIGGER om_ptw_no_delete BEFORE DELETE ON public.om_ptw_loto
  FOR EACH ROW EXECUTE FUNCTION public.om_permits_no_delete();
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'om_windows_no_delete'
                   AND tgrelid = 'public.om_maintenance_windows'::regclass) THEN
    CREATE TRIGGER om_windows_no_delete BEFORE DELETE ON public.om_maintenance_windows
  FOR EACH ROW EXECUTE FUNCTION public.om_permits_no_delete();
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.om_permits_settings(p_key text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = p_key;
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN
    RETURN '{"enabled":false}'::jsonb;
  END IF;
  RETURN v;
END $$;

-- Item 43 gate: mandatory lease/permit expired at a site blocks readiness/PAC
-- unless the documented EM/P1 emergency exception is claimed by the caller.
CREATE OR REPLACE FUNCTION public.om_permit_gate(p_site uuid, p_emergency boolean)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM public.om_lease_permit_obligations
   WHERE site_id = p_site AND mandatory AND status = 'active'
     AND valid_to IS NOT NULL AND valid_to < current_date;
  RETURN jsonb_build_object('allowed', n = 0 OR coalesce(p_emergency, false),
    'expired_mandatory', n, 'exception', n > 0 AND coalesce(p_emergency, false),
    'can_execute', false);
END $$;

-- Item 50 gate: an active freeze window covering the scope blocks scheduled
-- change; EM/P1 or authority-matrix approval is the recorded exception.
CREATE OR REPLACE FUNCTION public.om_freeze_gate(p_site uuid, p_project uuid,
  p_at timestamptz, p_emergency boolean, p_approved boolean,
  p_asset_class text DEFAULT NULL, p_region int DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM public.om_maintenance_windows
   WHERE freeze_enabled AND status IN ('approved','active')
     AND starts_at <= coalesce(p_at, now()) AND ends_at > coalesce(p_at, now())
     AND (scope_kind = 'system'
          OR (scope_kind = 'region' AND (p_region IS NULL OR scope_ref = p_region::text))
          OR (scope_kind = 'site' AND site_id = p_site)
          OR (scope_kind = 'asset_class' AND p_asset_class IS NOT NULL AND asset_class = p_asset_class)
          OR (scope_kind = 'project' AND project_id = p_project));
  RETURN jsonb_build_object('allowed',
      n = 0 OR coalesce(p_emergency, false) OR coalesce(p_approved, false),
    'freeze_windows', n,
    'exception', n > 0 AND (coalesce(p_emergency, false) OR coalesce(p_approved, false)),
    'can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_permits_board(p jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v text := nullif(current_setting('app.region_ids', true), '');
BEGIN
  PERFORM public.om_ops_guard(nullif(p ->> 'region_id', '')::int, 'view', false);
  RETURN jsonb_build_object('can_execute', false,
    'settings', jsonb_build_object(
      'leases_permits', public.om_permits_settings('om.leases_permits'),
      'ptw_loto', public.om_permits_settings('om.ptw_loto'),
      'maintenance_windows', public.om_permits_settings('om.maintenance_windows')),
    'obligations', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.valid_to NULLS LAST)
      FROM public.om_lease_permit_obligations x
      WHERE (v IS NULL OR v = '*' OR x.region_id::text = ANY (string_to_array(v, ',')))), '[]'::jsonb),
    'ptw', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC)
      FROM public.om_ptw_loto x
      WHERE (v IS NULL OR v = '*' OR x.region_id::text = ANY (string_to_array(v, ',')))), '[]'::jsonb),
    'windows', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.starts_at)
      FROM public.om_maintenance_windows x
      WHERE (v IS NULL OR v = '*' OR x.region_id::text = ANY (string_to_array(v, ',')))), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.om_permits_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.om_lease_permit_obligations%ROWTYPE; subj jsonb;
BEGIN
  PERFORM public.arc19_caller_check('om_permits_save');
  PERFORM public.om_ops_guard((p ->> 'region_id')::int, 'create', true);
  IF coalesce((public.om_permits_settings('om.leases_permits') ->> 'enabled')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'leases/permits are switched off (om.leases_permits)'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  INSERT INTO public.om_lease_permit_obligations
    (region_id, contract_id, site_id, project_id, permit_record_id, kind, mandatory,
     valid_from, valid_to, monthly_amount, currency, status)
  VALUES ((p ->> 'region_id')::int, nullif(p ->> 'contract_id', '')::uuid,
    (p ->> 'site_id')::uuid, nullif(p ->> 'project_id', '')::uuid,
    nullif(p ->> 'permit_record_id', '')::uuid, p ->> 'kind',
    coalesce((p ->> 'mandatory')::boolean, true),
    nullif(p ->> 'valid_from', '')::date, nullif(p ->> 'valid_to', '')::date,
    nullif(p ->> 'monthly_amount', '')::numeric, nullif(p ->> 'currency', ''),
    coalesce(nullif(p ->> 'status', ''), 'active'))
  RETURNING * INTO r;
  subj := jsonb_build_object('obligation_id', r.id, 'site_id', r.site_id,
    'kind', r.kind, 'valid_to', r.valid_to, 'region_id', r.region_id,
    'occurrence_key', 'om-permits:obligation:' || r.id, 'can_execute', false);
  INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
  VALUES ('om-permits:obligation:' || r.id, 'om_permits', 'obligation_saved', subj,
          public.automation_event_subject_key(subj, 'om-permits:obligation:' || r.id))
  ON CONFLICT (dedupe_key) DO NOTHING;
  RETURN to_jsonb(r) || jsonb_build_object('can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_ptw_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.om_ptw_loto%ROWTYPE; subj jsonb;
BEGIN
  PERFORM public.arc19_caller_check('om_ptw_save');
  PERFORM public.om_ops_guard((p ->> 'region_id')::int, 'create', true);
  IF coalesce((public.om_permits_settings('om.ptw_loto') ->> 'enabled')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'PTW/LOTO is switched off (om.ptw_loto)'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  IF nullif(p ->> 'id', '') IS NULL THEN
    INSERT INTO public.om_ptw_loto
      (region_id, work_order_record_id, site_id, asset_id, permit_record_id,
       requires_loto, ttl_expires_at, status, lock_owner_id)
    VALUES ((p ->> 'region_id')::int, nullif(p ->> 'work_order_record_id', '')::uuid,
      (p ->> 'site_id')::uuid, nullif(p ->> 'asset_id', '')::uuid,
      nullif(p ->> 'permit_record_id', '')::uuid,
      coalesce((p ->> 'requires_loto')::boolean, false),
      nullif(p ->> 'ttl_expires_at', '')::timestamptz,
      coalesce(nullif(p ->> 'status', ''), 'requested'),
      nullif(p ->> 'lock_owner_id', '')::uuid)
    RETURNING * INTO r;
  ELSE
    UPDATE public.om_ptw_loto SET
      status = coalesce(nullif(p ->> 'status', ''), status),
      ttl_expires_at = coalesce(nullif(p ->> 'ttl_expires_at', '')::timestamptz, ttl_expires_at),
      lock_owner_id = coalesce(nullif(p ->> 'lock_owner_id', '')::uuid, lock_owner_id),
      lock_released_by = coalesce(nullif(p ->> 'lock_released_by', '')::uuid, lock_released_by),
      break_glass_reason = coalesce(nullif(p ->> 'break_glass_reason', ''), break_glass_reason)
    WHERE id = (p ->> 'id')::uuid AND region_id = (p ->> 'region_id')::int
    RETURNING * INTO r;
    IF r.id IS NULL THEN
      RAISE EXCEPTION 'PTW not found in caller region' USING ERRCODE = 'no_data_found';
    END IF;
  END IF;
  subj := jsonb_build_object('ptw_id', r.id, 'site_id', r.site_id, 'status', r.status,
    'region_id', r.region_id,
    'occurrence_key', 'om-ptw:' || r.id || ':' || r.status, 'can_execute', false);
  INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
  VALUES ('om-ptw:' || r.id || ':' || r.status, 'om_ptw', 'ptw_' || r.status, subj,
          public.automation_event_subject_key(subj, 'om-ptw:' || r.id || ':' || r.status))
  ON CONFLICT (dedupe_key) DO NOTHING;
  RETURN to_jsonb(r) || jsonb_build_object('can_execute', false);
END $$;

CREATE OR REPLACE FUNCTION public.om_windows_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.om_maintenance_windows%ROWTYPE; subj jsonb;
BEGIN
  PERFORM public.arc19_caller_check('om_windows_save');
  PERFORM public.om_ops_guard((p ->> 'region_id')::int, 'create', true);
  IF coalesce((public.om_permits_settings('om.maintenance_windows') ->> 'enabled')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'maintenance windows are switched off (om.maintenance_windows)'
      USING ERRCODE = 'object_not_in_prerequisite_state';
  END IF;
  INSERT INTO public.om_maintenance_windows
    (region_id, scope_kind, scope_ref, site_id, project_id, asset_class,
     starts_at, ends_at, freeze_enabled, status)
  VALUES ((p ->> 'region_id')::int, p ->> 'scope_kind', nullif(p ->> 'scope_ref', ''),
    nullif(p ->> 'site_id', '')::uuid, nullif(p ->> 'project_id', '')::uuid,
    nullif(p ->> 'asset_class', ''), (p ->> 'starts_at')::timestamptz,
    (p ->> 'ends_at')::timestamptz, coalesce((p ->> 'freeze')::boolean, false),
    coalesce(nullif(p ->> 'status', ''), 'approved'))
  RETURNING * INTO r;
  subj := jsonb_build_object('window_id', r.id, 'scope_kind', r.scope_kind,
    'freeze', r.freeze_enabled, 'starts_at', r.starts_at, 'region_id', r.region_id,
    'occurrence_key', 'om-windows:' || r.id, 'can_execute', false);
  INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
  VALUES ('om-windows:' || r.id, 'om_windows', 'window_saved', subj,
          public.automation_event_subject_key(subj, 'om-windows:' || r.id))
  ON CONFLICT (dedupe_key) DO NOTHING;
  RETURN to_jsonb(r) || jsonb_build_object('can_execute', false);
END $$;

-- Expiry sweep: 90/60/30-day alerts through the one Outbox, deduped per
-- obligation + threshold + valid_to version. Safe to run repeatedly.
CREATE OR REPLACE FUNCTION public.om_permits_expiry_sweep() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n int := 0; x record; d int; subj jsonb; k text;
BEGIN
  PERFORM public.arc19_caller_check('om_permits_expiry_sweep');
  FOR x IN SELECT * FROM public.om_lease_permit_obligations
            WHERE status = 'active' AND valid_to IS NOT NULL
              AND valid_to BETWEEN current_date AND current_date + 90 LOOP
    FOREACH d IN ARRAY ARRAY[90, 60, 30] LOOP
      IF x.valid_to - current_date <= d THEN
        k := 'om-permits:expiry:' || x.id || ':' || d || ':' || x.valid_to;
        subj := jsonb_build_object('obligation_id', x.id, 'site_id', x.site_id,
          'kind', x.kind, 'valid_to', x.valid_to, 'alert_days', d,
          'region_id', x.region_id, 'occurrence_key', k, 'can_execute', false);
        INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key)
        VALUES (k, 'om_permits', 'obligation_expiry', subj,
                public.automation_event_subject_key(subj, k))
        ON CONFLICT (dedupe_key) DO NOTHING;
        n := n + 1;
      END IF;
    END LOOP;
  END LOOP;
  RETURN jsonb_build_object('alerts_considered', n, 'can_execute', false);
END $$;


-- Entity deletion (full CRUD): lease/permit obligation, PTW/LOTO or
-- maintenance window, delete grant inside the row's region scope,
-- snapshot in audit_log.
CREATE OR REPLACE FUNCTION public.om_permits_delete(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_entity text := p ->> 'entity';
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_region int; v_before jsonb; v_table text;
BEGIN
  PERFORM public.arc19_caller_check('om_permits_delete');
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'om permits: delete needs an id' USING ERRCODE = 'check_violation';
  END IF;
  IF v_entity = 'permit' THEN
    SELECT region_id, to_jsonb(t) INTO v_region, v_before FROM public.om_lease_permit_obligations t WHERE t.id = v_id FOR UPDATE;
    v_table := 'om_lease_permit_obligations';
  ELSIF v_entity = 'ptw' THEN
    SELECT region_id, to_jsonb(t) INTO v_region, v_before FROM public.om_ptw_loto t WHERE t.id = v_id FOR UPDATE;
    v_table := 'om_ptw_loto';
  ELSIF v_entity = 'window' THEN
    SELECT region_id, to_jsonb(t) INTO v_region, v_before FROM public.om_maintenance_windows t WHERE t.id = v_id FOR UPDATE;
    v_table := 'om_maintenance_windows';
  ELSE
    RAISE EXCEPTION 'om permits: unknown deletable entity %', v_entity USING ERRCODE = 'check_violation';
  END IF;
  IF v_before IS NULL THEN
    RAISE EXCEPTION 'om permits: % not found', v_entity USING ERRCODE = 'no_data_found';
  END IF;
  PERFORM public.om_ops_guard(v_region, 'delete', false);
  PERFORM set_config('app.om_entity_delete', '1', true);
  IF v_entity = 'permit' THEN
    DELETE FROM public.om_lease_permit_obligations WHERE id = v_id;
  ELSIF v_entity = 'ptw' THEN
    DELETE FROM public.om_ptw_loto WHERE id = v_id;
  ELSE
    DELETE FROM public.om_maintenance_windows WHERE id = v_id;
  END IF;
  INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
  VALUES ('om_entity_delete', v_table, v_id::text,
          jsonb_build_object('deleted', true, 'snapshot', v_before),
          coalesce(nullif(btrim(p ->> 'reason'), ''), 'entity deleted from O&M permits'));
  RETURN jsonb_build_object('ok', true, 'entity', v_entity, 'id', v_id, 'deleted', true, 'can_execute', false);
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'om_permits_settings(text)', 'om_permit_gate(uuid,boolean)',
    'om_freeze_gate(uuid,uuid,timestamptz,boolean,boolean,text,int)',
    'om_permits_board(jsonb)', 'om_permits_save(jsonb)', 'om_ptw_save(jsonb)',
    'om_windows_save(jsonb)', 'om_permits_expiry_sweep()', 'om_permits_delete(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;

-- Items 43/49/50 wiring completion: the gates above are enforced by DB
-- triggers on the real work paths (planned ticket, PM due, PAC readiness),
-- not only callable functions. OFF settings = no block (activation-only).
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS freeze_approved boolean NOT NULL DEFAULT false;
ALTER TABLE public.om_tickets ADD COLUMN IF NOT EXISTS emergency_exception boolean NOT NULL DEFAULT false;

DO $$ DECLARE r record; BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('om_ptw_loto','lock_owner_id','users','om_ptw_lock_owner_fk'),
    ('om_ptw_loto','lock_released_by','users','om_ptw_lock_released_fk')
  ) AS v(tbl, col, target, con) LOOP
    IF to_regclass('public.' || r.target) IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = r.con) THEN
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (%I) REFERENCES public.%I(id) ON DELETE RESTRICT',
                     r.tbl, r.con, r.col, r.target);
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.om_ticket_gate_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_emergency boolean := coalesce(NEW.emergency_exception, false)
  OR (NEW.work_type = 'EM' AND NEW.priority = 'P1');
BEGIN
  -- Item 43: expired mandatory permit blocks new planned work (PM/CM).
  IF NEW.work_type IN ('PM','CM') AND NEW.site_id IS NOT NULL
     AND coalesce((public.om_permits_settings('om.leases_permits') ->> 'enabled')::boolean, false)
     AND NOT (public.om_permit_gate(NEW.site_id, v_emergency) ->> 'allowed')::boolean THEN
    RAISE EXCEPTION 'om permits: expired mandatory lease/permit at site blocks planned work (EM/P1 exception only)'
      USING ERRCODE = 'restrict_violation';
  END IF;
  -- Item 50: active change freeze blocks scheduled PM/CM change.
  IF NEW.work_type IN ('PM','CM')
     AND coalesce((public.om_permits_settings('om.maintenance_windows') ->> 'enabled')::boolean, false)
     AND NOT (public.om_freeze_gate(NEW.site_id, NEW.project_id, now(), v_emergency,
                coalesce(NEW.freeze_approved, false), NULL, NEW.region_id) ->> 'allowed')::boolean THEN
    RAISE EXCEPTION 'om windows: change freeze blocks scheduled work (EM/P1 or authority-matrix approval only)'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'om_ticket_gate_guard'
                   AND tgrelid = 'public.om_tickets'::regclass) THEN
    CREATE TRIGGER om_ticket_gate_guard BEFORE INSERT ON public.om_tickets
      FOR EACH ROW EXECUTE FUNCTION public.om_ticket_gate_guard();
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.om_readiness_permit_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_site uuid;
BEGIN
  IF NEW.decision IN ('GO','CONDITIONAL_GO')
     AND coalesce((public.om_permits_settings('om.leases_permits') ->> 'enabled')::boolean, false) THEN
    SELECT id INTO v_site FROM public.sites
     WHERE site_code = NEW.site_code AND region_id = NEW.region_id LIMIT 1;
    IF v_site IS NOT NULL
       AND NOT (public.om_permit_gate(v_site, false) ->> 'allowed')::boolean THEN
      RAISE EXCEPTION 'om permits: expired mandatory lease/permit blocks Readiness/PAC GO'
        USING ERRCODE = 'restrict_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF to_regclass('public.om_readiness_assessments') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'om_readiness_permit_guard'
                   AND tgrelid = 'public.om_readiness_assessments'::regclass) THEN
    CREATE TRIGGER om_readiness_permit_guard BEFORE INSERT OR UPDATE ON public.om_readiness_assessments
      FOR EACH ROW EXECUTE FUNCTION public.om_readiness_permit_guard();
  END IF;
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['om_ticket_gate_guard()', 'om_readiness_permit_guard()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('om_permits_ptw_windows_applied', 'workflow', NULL,
        jsonb_build_object('migration', 999752, 'items', jsonb_build_array(43, 49, 50),
          'can_execute', false,
          'note', 'Lease/permit obligations, PTW/LOTO, maintenance windows/change freeze over existing registers; off by default.'),
        'Items 43/49/50 (999752): FK RESTRICT, DB guards, Outbox dedupe, settings OFF, FORCE RLS.');

-- ARC-08: row-level security on the new table(s) in the same migration (202701021350_om_permits_ptw_windows); signed-in read policy follows 99999992, writes stay through the definer doors.
ALTER TABLE public.om_lease_permit_obligations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.om_lease_permit_obligations FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_signed_in_read ON public.om_lease_permit_obligations FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
ALTER TABLE public.om_ptw_loto ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.om_ptw_loto FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_signed_in_read ON public.om_ptw_loto FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
ALTER TABLE public.om_maintenance_windows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.om_maintenance_windows FORCE ROW LEVEL SECURITY;
CREATE POLICY arc08_signed_in_read ON public.om_maintenance_windows FOR SELECT TO sham_app, pmis_app USING (public.app_actor() IS NOT NULL);
