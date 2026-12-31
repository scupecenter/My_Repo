-- 202612311852_dom23_stock_transfer_locations (DOM-23, depends DOM-22):
-- regional stores, vans and site-to-site moves become real: wh_locations
-- (central is the first row), wh_transfers with requested/sent/received
-- states and serial lines, in-transit quantity per location/item,
-- reservation rows tied to a site plan or work order, and a reorder
-- level per location. wh_movements gains from/to location columns and
-- the transfer kind. Bins inside a store stay with their own carrier
-- (#3226 merges on top in Phase B; locations do not rebuild bins).
-- Activation: Warehouse > Transfers (locations section) and the
-- warehouse.locations setting; no manual SQL/shell/env.
-- Mirror: db/sql byte-identical.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.wh_locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (char_length(btrim(code)) BETWEEN 1 AND 40),
  name_en text NOT NULL, name_ar text NOT NULL,
  kind text NOT NULL DEFAULT 'store' CHECK (kind IN ('store','van','site','region')),
  site_id uuid REFERENCES public.sites (id) ON DELETE SET NULL,
  region_id integer,
  keeper_id uuid REFERENCES public.users (id) ON DELETE SET NULL,
  is_central boolean NOT NULL DEFAULT false,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1);
CREATE UNIQUE INDEX IF NOT EXISTS wh_locations_one_central
  ON public.wh_locations (is_central) WHERE is_central;
INSERT INTO public.wh_locations (code, name_en, name_ar, kind, is_central)
VALUES ('CENTRAL', 'Central warehouse', 'المستودع المركزي', 'store', true)
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.wh_transfers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  doc_no text UNIQUE,
  from_location_id uuid NOT NULL REFERENCES public.wh_locations (id),
  to_location_id uuid NOT NULL REFERENCES public.wh_locations (id),
  state text NOT NULL DEFAULT 'requested'
    CHECK (state IN ('requested','sent','received','cancelled')),
  reason text NOT NULL CHECK (char_length(btrim(reason)) >= 3),
  requested_by uuid NOT NULL REFERENCES public.users (id),
  sent_by uuid REFERENCES public.users (id), sent_at timestamptz,
  received_by uuid REFERENCES public.users (id), received_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  CHECK (from_location_id <> to_location_id));
CREATE TABLE IF NOT EXISTS public.wh_transfer_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  transfer_id uuid NOT NULL REFERENCES public.wh_transfers (id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES public.warehouse_items (id),
  qty numeric(14,3) NOT NULL CHECK (qty > 0),
  serials text[] NOT NULL DEFAULT ARRAY[]::text[],
  UNIQUE (transfer_id, item_id));
CREATE INDEX IF NOT EXISTS wh_transfers_state_idx ON public.wh_transfers (state, created_at DESC);

CREATE TABLE IF NOT EXISTS public.wh_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id uuid NOT NULL REFERENCES public.warehouse_items (id),
  location_id uuid NOT NULL REFERENCES public.wh_locations (id),
  qty numeric(14,3) NOT NULL CHECK (qty > 0),
  site_id uuid REFERENCES public.sites (id) ON DELETE SET NULL,
  site_plan_ref text, work_order_ref text,
  state text NOT NULL DEFAULT 'active' CHECK (state IN ('active','released','fulfilled')),
  expires_at date,
  created_by uuid NOT NULL REFERENCES public.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (site_plan_ref IS NOT NULL OR work_order_ref IS NOT NULL OR site_id IS NOT NULL));
CREATE TABLE IF NOT EXISTS public.wh_location_reorder (
  location_id uuid NOT NULL REFERENCES public.wh_locations (id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES public.warehouse_items (id) ON DELETE CASCADE,
  reorder_level numeric(14,3) NOT NULL DEFAULT 0 CHECK (reorder_level >= 0),
  PRIMARY KEY (location_id, item_id));

ALTER TABLE public.wh_movements
  ADD COLUMN IF NOT EXISTS from_location_id uuid REFERENCES public.wh_locations (id),
  ADD COLUMN IF NOT EXISTS to_location_id uuid REFERENCES public.wh_locations (id);
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'wh_movements_kind_check') THEN
    ALTER TABLE public.wh_movements DROP CONSTRAINT wh_movements_kind_check;
  END IF;
  ALTER TABLE public.wh_movements ADD CONSTRAINT wh_movements_kind_check
    CHECK (kind IN ('issue','return','receipt','adjustment','quarantine_exit','transfer'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
ALTER TABLE public.warehouse_serials
  ADD COLUMN IF NOT EXISTS location_id uuid REFERENCES public.wh_locations (id);
UPDATE public.warehouse_serials s SET location_id = c.id
FROM public.wh_locations c
WHERE c.is_central AND s.location_id IS NULL AND s.status = 'In Stock';

-- Per-location levels: central on-hand is the derived central stock
-- (wh_stock_levels) adjusted by transfers; other locations hold what
-- they received minus what they sent. In-transit is sent-not-received
-- toward the location; reserved is active reservation rows.
CREATE OR REPLACE FUNCTION public.wh_location_levels_json(p_location uuid DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  WITH loc AS (SELECT * FROM public.wh_locations WHERE p_location IS NULL OR id = p_location),
  moved AS (
    SELECT l.id AS location_id, tl.item_id,
      sum(CASE WHEN t.to_location_id = l.id AND t.state = 'received' THEN tl.qty ELSE 0 END)
      - sum(CASE WHEN t.from_location_id = l.id AND t.state IN ('sent','received') THEN tl.qty ELSE 0 END) AS delta,
      sum(CASE WHEN t.to_location_id = l.id AND t.state = 'sent' THEN tl.qty ELSE 0 END) AS in_transit
    FROM loc l
    JOIN public.wh_transfers t ON t.from_location_id = l.id OR t.to_location_id = l.id
    JOIN public.wh_transfer_lines tl ON tl.transfer_id = t.id
    WHERE t.state <> 'cancelled'
    GROUP BY l.id, tl.item_id),
  central AS (SELECT item_id, on_hand FROM public.wh_stock_levels(NULL, NULL))
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'location_id', l.id, 'location_code', l.code, 'is_central', l.is_central,
      'item_id', i.id, 'item_code', i.item_code, 'item_name_en', i.name, 'item_name_ar', i.name_ar,
      'on_hand', (CASE WHEN l.is_central THEN coalesce(c.on_hand,0) ELSE 0 END) + coalesce(mv.delta,0),
      'in_transit', coalesce(mv.in_transit,0),
      'reserved', coalesce((SELECT sum(r.qty) FROM public.wh_reservations r
        WHERE r.location_id = l.id AND r.item_id = i.id AND r.state = 'active'
          AND (r.expires_at IS NULL OR r.expires_at >= current_date)),0),
      'reorder_level', coalesce(ro.reorder_level,0),
      'below_reorder', ro.reorder_level IS NOT NULL AND ro.reorder_level > 0 AND
        ((CASE WHEN l.is_central THEN coalesce(c.on_hand,0) ELSE 0 END) + coalesce(mv.delta,0)) <= ro.reorder_level)
      ORDER BY l.code, i.item_code), '[]'::jsonb)
  FROM loc l CROSS JOIN public.warehouse_items i
  LEFT JOIN moved mv ON mv.location_id = l.id AND mv.item_id = i.id
  LEFT JOIN central c ON c.item_id = i.id
  LEFT JOIN public.wh_location_reorder ro ON ro.location_id = l.id AND ro.item_id = i.id
  WHERE i.is_active AND (mv.item_id IS NOT NULL OR ro.item_id IS NOT NULL
    OR (l.is_central AND coalesce(c.on_hand,0) <> 0))
$$;

CREATE OR REPLACE FUNCTION public.wh_locations_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('items', coalesce(jsonb_agg(jsonb_build_object(
      'id', l.id, 'code', l.code, 'name_en', l.name_en, 'name_ar', l.name_ar,
      'kind', l.kind, 'site_id', l.site_id, 'region_id', l.region_id,
      'keeper_id', l.keeper_id, 'keeper_name', u.display_name,
      'is_central', l.is_central, 'is_active', l.is_active, 'version', l.version)
      ORDER BY l.is_central DESC, l.code), '[]'::jsonb),
    'levels', public.wh_location_levels_json(NULL),
    'transfers', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', t.id, 'doc_no', t.doc_no, 'state', t.state, 'reason', t.reason,
        'from_location_id', t.from_location_id, 'to_location_id', t.to_location_id,
        'from_code', fl.code, 'to_code', tl2.code,
        'created_at', t.created_at, 'sent_at', t.sent_at, 'received_at', t.received_at,
        'version', t.version,
        'lines', coalesce((SELECT jsonb_agg(jsonb_build_object(
            'item_id', ln.item_id, 'item_code', wi.item_code, 'qty', ln.qty,
            'serials', to_jsonb(ln.serials)) ORDER BY wi.item_code)
          FROM public.wh_transfer_lines ln JOIN public.warehouse_items wi ON wi.id = ln.item_id
          WHERE ln.transfer_id = t.id), '[]'::jsonb)) ORDER BY t.created_at DESC)
      FROM public.wh_transfers t
      JOIN public.wh_locations fl ON fl.id = t.from_location_id
      JOIN public.wh_locations tl2 ON tl2.id = t.to_location_id), '[]'::jsonb),
    'reservations', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', r.id, 'item_id', r.item_id, 'item_code', wi.item_code,
        'location_id', r.location_id, 'qty', r.qty, 'site_id', r.site_id,
        'site_plan_ref', r.site_plan_ref, 'work_order_ref', r.work_order_ref,
        'state', r.state, 'expires_at', r.expires_at) ORDER BY r.created_at DESC)
      FROM public.wh_reservations r JOIN public.warehouse_items wi ON wi.id = r.item_id
      WHERE r.state = 'active'), '[]'::jsonb))
  FROM public.wh_locations l LEFT JOIN public.users u ON u.id = l.keeper_id
$$;

CREATE OR REPLACE FUNCTION public.wh_location_save(p_body jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.wh_locations%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('warehouse_items', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.wh_locations AS l (id, code, name_en, name_ar, kind, site_id, region_id, keeper_id, is_active)
  VALUES (coalesce(nullif(p_body ->> 'id','')::uuid, gen_random_uuid()),
    upper(btrim(p_body ->> 'code')), p_body ->> 'name_en', p_body ->> 'name_ar',
    coalesce(p_body ->> 'kind','store'), nullif(p_body ->> 'site_id','')::uuid,
    (p_body ->> 'region_id')::int, nullif(p_body ->> 'keeper_id','')::uuid,
    coalesce((p_body ->> 'is_active')::boolean, true))
  ON CONFLICT (id) DO UPDATE SET code = EXCLUDED.code, name_en = EXCLUDED.name_en,
    name_ar = EXCLUDED.name_ar, kind = EXCLUDED.kind, site_id = EXCLUDED.site_id,
    region_id = EXCLUDED.region_id, keeper_id = EXCLUDED.keeper_id,
    is_active = EXCLUDED.is_active, updated_at = now(), version = l.version + 1
  RETURNING l.* INTO r;
  PERFORM public.log_audit_write('wh_location_save','wh_location',r.id::text,NULL,to_jsonb(r),p_reason);
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION public.wh_transfer_create(p_body jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.wh_transfers%ROWTYPE; ln jsonb; actor uuid := public.app_actor();
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE='insufficient_privilege'; END IF;
  INSERT INTO public.wh_transfers (from_location_id, to_location_id, reason, requested_by)
  VALUES ((p_body ->> 'from_location_id')::uuid, (p_body ->> 'to_location_id')::uuid,
          p_body ->> 'reason', actor) RETURNING * INTO t;
  UPDATE public.wh_transfers SET doc_no = 'TRF-' || lpad((SELECT count(*) FROM public.wh_transfers)::text, 6, '0')
   WHERE id = t.id RETURNING * INTO t;
  FOR ln IN SELECT * FROM jsonb_array_elements(coalesce(p_body -> 'lines','[]'::jsonb)) LOOP
    INSERT INTO public.wh_transfer_lines (transfer_id, item_id, qty, serials)
    VALUES (t.id, (ln ->> 'item_id')::uuid, (ln ->> 'qty')::numeric,
      coalesce(ARRAY(SELECT jsonb_array_elements_text(coalesce(ln -> 'serials','[]'::jsonb))), ARRAY[]::text[]));
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM public.wh_transfer_lines WHERE transfer_id = t.id) THEN
    RAISE EXCEPTION 'transfer needs at least one line' USING ERRCODE='check_violation'; END IF;
  PERFORM public.log_audit_write('wh_transfer_create','wh_transfer',t.id::text,NULL,to_jsonb(t),t.reason);
  RETURN to_jsonb(t);
END $$;

CREATE OR REPLACE FUNCTION public.wh_transfer_transition(p_id uuid, p_to text, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.wh_transfers%ROWTYPE; actor uuid := public.app_actor();
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE='insufficient_privilege'; END IF;
  SELECT * INTO t FROM public.wh_transfers WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'transfer not found' USING ERRCODE='no_data_found'; END IF;
  IF p_to = 'sent' AND t.state = 'requested' THEN
    UPDATE public.wh_transfers SET state='sent', sent_by=actor, sent_at=now(),
      updated_at=now(), version=version+1 WHERE id=p_id RETURNING * INTO t;
    UPDATE public.warehouse_serials s SET location_id = NULL
    FROM public.wh_transfer_lines ln
    WHERE ln.transfer_id = p_id AND s.item_id = ln.item_id AND s.serial_no = ANY (ln.serials);
  ELSIF p_to = 'received' AND t.state = 'sent' THEN
    UPDATE public.wh_transfers SET state='received', received_by=actor, received_at=now(),
      updated_at=now(), version=version+1 WHERE id=p_id RETURNING * INTO t;
    UPDATE public.warehouse_serials s SET location_id = t.to_location_id, status='In Stock'
    FROM public.wh_transfer_lines ln
    WHERE ln.transfer_id = p_id AND s.item_id = ln.item_id AND s.serial_no = ANY (ln.serials);
  ELSIF p_to = 'cancelled' AND t.state = 'requested' THEN
    UPDATE public.wh_transfers SET state='cancelled', updated_at=now(), version=version+1
     WHERE id=p_id RETURNING * INTO t;
  ELSE
    RAISE EXCEPTION 'invalid transfer transition % -> %', t.state, p_to USING ERRCODE='check_violation';
  END IF;
  PERFORM public.log_audit_write('wh_transfer_' || p_to,'wh_transfer',t.id::text,NULL,to_jsonb(t),p_reason);
  RETURN to_jsonb(t) || jsonb_build_object('levels', public.wh_location_levels_json(NULL));
END $$;

CREATE OR REPLACE FUNCTION public.wh_reservation_create(p_body jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.wh_reservations%ROWTYPE; actor uuid := public.app_actor();
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE='insufficient_privilege'; END IF;
  INSERT INTO public.wh_reservations (item_id, location_id, qty, site_id, site_plan_ref, work_order_ref, expires_at, created_by)
  VALUES ((p_body ->> 'item_id')::uuid, (p_body ->> 'location_id')::uuid, (p_body ->> 'qty')::numeric,
    nullif(p_body ->> 'site_id','')::uuid, nullif(p_body ->> 'site_plan_ref',''),
    nullif(p_body ->> 'work_order_ref',''), nullif(p_body ->> 'expires_at','')::date, actor)
  RETURNING * INTO r;
  PERFORM public.log_audit_write('wh_reservation_create','wh_reservation',r.id::text,NULL,to_jsonb(r),p_body ->> 'reason');
  RETURN to_jsonb(r);
END $$;

CREATE OR REPLACE FUNCTION public.wh_reorder_set(p_body jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('warehouse_items', true);
  INSERT INTO public.wh_location_reorder (location_id, item_id, reorder_level)
  VALUES ((p_body ->> 'location_id')::uuid, (p_body ->> 'item_id')::uuid, (p_body ->> 'reorder_level')::numeric)
  ON CONFLICT (location_id, item_id) DO UPDATE SET reorder_level = EXCLUDED.reorder_level;
  RETURN jsonb_build_object('levels', public.wh_location_levels_json((p_body ->> 'location_id')::uuid));
END $$;

DO $$
DECLARE t text; f text; r text;
BEGIN
  FOREACH t IN ARRAY ARRAY['wh_locations','wh_transfers','wh_transfer_lines','wh_reservations','wh_location_reorder'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename=t AND policyname='rls_seed_write') THEN
      EXECUTE format('CREATE POLICY rls_seed_write ON public.%I FOR ALL TO sham_app, pmis_app, sham_migrator, sham_reset_owner, sham_definer, sham_identity_owner USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding())', t);
    END IF;
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['wh_locations_json()','wh_location_levels_json(uuid)','wh_location_save(jsonb,text)',
      'wh_transfer_create(jsonb)','wh_transfer_transition(uuid,text,text)','wh_reservation_create(jsonb)','wh_reorder_set(jsonb)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','sham_definer','pmis_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at,
   scopes, validation, editor, audit_policy, consumers) VALUES
  ('warehouse.locations','warehouse','object','{"enabled":true}'::jsonb,NULL,'/warehouse',
   'Stock locations, transfers, reservations and per-location reorder levels (DOM-23).',
   '202612311852 DOM-23',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"warehouse","label_en":"Warehouse locations","label_ar":"مواقع المستودع","order":52}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/warehouse","en":"Warehouse transfers","ar":"تحويلات المستودع"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- DOM-23 repair: definer owner for every door; sham_app EXECUTE only for
-- entry doors (API/job-called), internal helpers stay owner-only.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = ANY (ARRAY['wh_location_levels_json','wh_location_save','wh_locations_json','wh_reorder_set','wh_reservation_create','wh_transfer_create','wh_transfer_transition'])
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC', r.proname, r.args);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%I(%s) OWNER TO sham_definer', r.proname, r.args);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_definer', r.proname, r.args);
    END IF;
    IF r.proname = ANY (ARRAY['wh_locations_json','wh_location_levels_json','wh_location_save','wh_transfer_create','wh_transfer_transition','wh_reservation_create','wh_reorder_set'])
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_app', r.proname, r.args);
    END IF;
  END LOOP;
END $$;
