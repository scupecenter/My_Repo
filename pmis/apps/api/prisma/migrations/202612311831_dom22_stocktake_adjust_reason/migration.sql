-- 202612311831_dom22_stocktake_adjust_reason (DOM-22): stocktake can be
-- posted. New AdjustmentReason list + adjust_reason field for adj/open
-- (ReturnReason stays on return documents), free text belongs in remark,
-- and a real stocktake session wh_counts/wh_count_lines (scope, started_by,
-- frozen book quantity, blind count, recount above tolerance, counted_by,
-- state, approval creating ONE pending adjustment). Mirror identical.
SELECT set_config('app.region_ids', '*', true);
INSERT INTO public.list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('AdjustmentReason','Adjustment reason','سبب التسوية',false,'pending',false,'Why an adjustment or opening document changes stock (DOM-22).'),
  ('ReturnReason','Return reason','سبب الإرجاع',false,'pending',false,'Why a return note comes back (DOM-22).')
ON CONFLICT (code) DO NOTHING;
INSERT INTO public.list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('AdjustmentReason','count difference','Count difference','فرق جرد',10),
  ('AdjustmentReason','damage','Damage','تلف',20),
  ('AdjustmentReason','loss','Loss','فقدان',30),
  ('AdjustmentReason','correction','Correction','تصحيح',40),
  ('AdjustmentReason','opening','Opening','رصيد افتتاحي',50),
  ('AdjustmentReason','other','Other','أخرى',60),
  ('ReturnReason','Faulty or Damaged','Faulty or Damaged','معيب أو تالف',10),
  ('ReturnReason','Relocation','Relocation','نقل موقع',20),
  ('ReturnReason','Cancellation','Cancellation','إلغاء',30),
  ('ReturnReason','Other','Other','أخرى',40),
  ('ReturnReason','Dismantle','Dismantle','تفكيك',50)
ON CONFLICT (catalogue_code, code) DO NOTHING;
INSERT INTO public.register_fields
  (register_key, code, label_en, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue)
VALUES ('warehouse','adjust_reason','Adjustment reason','list_code',false,false,false,NULL,true,'Adjustment',55,'AdjustmentReason')
ON CONFLICT (register_key, code) DO UPDATE SET field_type='list_code',
  list_catalogue='AdjustmentReason', options=NULL, section='Adjustment';
UPDATE public.register_fields SET field_type='list_code', list_catalogue='ReturnReason', options=NULL
 WHERE register_key='warehouse' AND code='reason';

CREATE TABLE IF NOT EXISTS public.wh_counts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid REFERENCES public.sites(id),
  region_id integer,
  blind boolean NOT NULL DEFAULT false,
  tolerance numeric(14,3) NOT NULL DEFAULT 0 CHECK (tolerance >= 0),
  state text NOT NULL DEFAULT 'counting'
    CHECK (state IN ('counting','recount_required','counted','approved','cancelled')),
  adjust_reason text NOT NULL DEFAULT 'count difference'
    CHECK (adjust_reason IN ('count difference','damage','loss','correction','opening','other')),
  remark text,
  started_by uuid NOT NULL REFERENCES public.users(id),
  counted_by uuid REFERENCES public.users(id),
  approved_by uuid REFERENCES public.users(id),
  approved_at timestamptz,
  movement_id uuid REFERENCES public.wh_movements(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS public.wh_count_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  count_id uuid NOT NULL REFERENCES public.wh_counts(id) ON DELETE CASCADE,
  item_id uuid NOT NULL REFERENCES public.warehouse_items(id),
  book_qty numeric(14,3) NOT NULL,
  counted_qty numeric(14,3) CHECK (counted_qty IS NULL OR counted_qty >= 0),
  recount_qty numeric(14,3) CHECK (recount_qty IS NULL OR recount_qty >= 0),
  counted_by uuid REFERENCES public.users(id),
  counted_at timestamptz,
  UNIQUE (count_id, item_id));
CREATE INDEX IF NOT EXISTS wh_counts_state_idx ON public.wh_counts (state, created_at DESC);
ALTER TABLE public.wh_counts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wh_counts FORCE ROW LEVEL SECURITY;
ALTER TABLE public.wh_count_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.wh_count_lines FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_seed_write ON public.wh_counts;
CREATE POLICY rls_seed_write ON public.wh_counts FOR ALL
  TO sham_app, pmis_app, sham_migrator, sham_reset_owner, sham_definer, sham_identity_owner
  USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
DROP POLICY IF EXISTS rls_seed_write ON public.wh_count_lines;
CREATE POLICY rls_seed_write ON public.wh_count_lines FOR ALL
  TO sham_app, pmis_app, sham_migrator, sham_reset_owner, sham_definer, sham_identity_owner
  USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());

CREATE OR REPLACE FUNCTION public.wh_count_json(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE c public.wh_counts%ROWTYPE;
BEGIN
  SELECT * INTO c FROM public.wh_counts WHERE id = p_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object('id',c.id,'site_id',c.site_id,'blind',c.blind,'tolerance',c.tolerance,
    'state',c.state,'adjust_reason',c.adjust_reason,'remark',c.remark,
    'started_by',c.started_by,'counted_by',c.counted_by,'approved_by',c.approved_by,
    'movement_id',c.movement_id,'created_at',c.created_at,'version',c.version,
    'lines', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'item_id',l.item_id,'item_code',i.item_code,'item_name',i.name,'uom',i.unit,
        'book_qty', CASE WHEN c.blind AND c.state='counting' THEN NULL ELSE l.book_qty END,
        'counted_qty',l.counted_qty,'recount_qty',l.recount_qty,
        'variance', CASE WHEN coalesce(l.recount_qty,l.counted_qty) IS NULL THEN NULL
                         ELSE coalesce(l.recount_qty,l.counted_qty) - l.book_qty END,
        'needs_recount', coalesce(l.counted_qty IS NOT NULL AND l.recount_qty IS NULL
                         AND abs(l.counted_qty - l.book_qty) > c.tolerance, false))
        ORDER BY i.item_code)
      FROM public.wh_count_lines l JOIN public.warehouse_items i ON i.id = l.item_id
      WHERE l.count_id = c.id),'[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.wh_counts_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(public.wh_count_json(c.id) ORDER BY c.created_at DESC),'[]'::jsonb)
    FROM (SELECT id, created_at FROM public.wh_counts ORDER BY created_at DESC LIMIT 50) c
$$;

CREATE OR REPLACE FUNCTION public.wh_count_start(p_site uuid, p_blind boolean,
  p_tolerance numeric, p_adjust_reason text, p_remark text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); cid uuid; reg int;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE='insufficient_privilege'; END IF;
  IF char_length(btrim(coalesce(p_reason,''))) < 3 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/reason','required','A reason of at least 3 characters.'))); END IF;
  IF coalesce(p_adjust_reason,'count difference') NOT IN
     ('count difference','damage','loss','correction','opening','other') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/adjust_reason','not_in_list','Not a value of the AdjustmentReason list.'))); END IF;
  IF p_site IS NOT NULL THEN
    SELECT region_id INTO reg FROM public.sites WHERE id = p_site AND is_active;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  END IF;
  INSERT INTO public.wh_counts (site_id,region_id,blind,tolerance,adjust_reason,remark,started_by)
  VALUES (p_site,reg,coalesce(p_blind,false),greatest(coalesce(p_tolerance,0),0),
          coalesce(p_adjust_reason,'count difference'),nullif(btrim(coalesce(p_remark,'')),''),actor)
  RETURNING id INTO cid;
  INSERT INTO public.wh_count_lines (count_id,item_id,book_qty)
  SELECT cid, s.item_id, s.on_hand FROM public.wh_stock_levels(NULL,p_site) s WHERE s.on_hand <> 0;
  PERFORM public.log_audit_write('wh_count_start','wh_count',cid::text,NULL,
    jsonb_build_object('site_id',p_site,'blind',coalesce(p_blind,false)),NULL,NULL,p_reason);
  RETURN public.wh_count_json(cid);
END $$;

CREATE OR REPLACE FUNCTION public.wh_count_record(p_id uuid, p_lines jsonb, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); c public.wh_counts%ROWTYPE; ln jsonb; iid uuid; q numeric; bq numeric;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE='insufficient_privilege'; END IF;
  SELECT * INTO c FROM public.wh_counts WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF c.state NOT IN ('counting','recount_required','counted') THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail','This count is ' || c.state || '.')); END IF;
  FOR ln IN SELECT value FROM jsonb_array_elements(coalesce(p_lines,'[]'::jsonb)) LOOP
    iid := (ln ->> 'item_id')::uuid; q := (ln ->> 'counted_qty')::numeric;
    IF q IS NULL OR q < 0 THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/lines','invalid','A counted quantity of zero or more.'))); END IF;
    SELECT book_qty INTO bq FROM public.wh_count_lines WHERE count_id = p_id AND item_id = iid;
    IF NOT FOUND THEN
      SELECT on_hand INTO bq FROM public.wh_stock_levels(iid, c.site_id);
      INSERT INTO public.wh_count_lines (count_id,item_id,book_qty) VALUES (p_id,iid,coalesce(bq,0));
    END IF;
    IF c.state = 'recount_required' THEN
      UPDATE public.wh_count_lines SET recount_qty = q, counted_by = actor, counted_at = now()
       WHERE count_id = p_id AND item_id = iid;
    ELSE
      UPDATE public.wh_count_lines SET counted_qty = q, counted_by = actor, counted_at = now()
       WHERE count_id = p_id AND item_id = iid;
    END IF;
  END LOOP;
  UPDATE public.wh_counts SET counted_by = actor, updated_at = now(), version = version + 1,
    state = CASE WHEN EXISTS (SELECT 1 FROM public.wh_count_lines l WHERE l.count_id = p_id
                   AND l.counted_qty IS NOT NULL AND l.recount_qty IS NULL
                   AND abs(l.counted_qty - l.book_qty) > c.tolerance)
                 THEN 'recount_required' ELSE 'counted' END
   WHERE id = p_id;
  PERFORM public.log_audit_write('wh_count_record','wh_count',p_id::text,NULL,
    jsonb_build_object('lines',jsonb_array_length(coalesce(p_lines,'[]'::jsonb))),NULL,NULL,p_reason);
  RETURN public.wh_count_json(p_id);
END $$;

CREATE OR REPLACE FUNCTION public.wh_count_approve(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); c public.wh_counts%ROWTYPE; mid uuid; lines jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE='insufficient_privilege'; END IF;
  IF char_length(btrim(coalesce(p_reason,''))) < 3 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/reason','required','A reason of at least 3 characters.'))); END IF;
  SELECT * INTO c FROM public.wh_counts WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF c.state = 'recount_required' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object(
      'detail','Lines beyond the tolerance need a recount before approval.')); END IF;
  IF c.state <> 'counted' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail','This count is ' || c.state || '.')); END IF;
  IF c.counted_by IS NOT NULL AND c.counted_by = actor AND NOT public.app_user_is_system_admin(actor) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object(
      'detail','The counter cannot approve their own count.')); END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('item_id',l.item_id,
           'qty', coalesce(l.recount_qty,l.counted_qty) - l.book_qty)),'[]'::jsonb) INTO lines
    FROM public.wh_count_lines l
   WHERE l.count_id = p_id AND coalesce(l.recount_qty,l.counted_qty) IS NOT NULL
     AND coalesce(l.recount_qty,l.counted_qty) <> l.book_qty;
  IF jsonb_array_length(lines) = 0 THEN
    UPDATE public.wh_counts SET state='approved', approved_by=actor, approved_at=now(),
      updated_at=now(), version=version+1 WHERE id=p_id;
    PERFORM public.log_audit_write('wh_count_approve','wh_count',p_id::text,NULL,
      jsonb_build_object('movement_id',NULL,'variance_lines',0),NULL,NULL,p_reason);
    RETURN public.wh_count_json(p_id);
  END IF;
  mid := public.wh_create_movement('adj', c.site_id,
    jsonb_build_object('adjust_reason',c.adjust_reason,
      'remark', coalesce(c.remark,'Stocktake ' || p_id::text)), lines);
  UPDATE public.wh_counts SET state='approved', approved_by=actor, approved_at=now(),
    movement_id=mid, updated_at=now(), version=version+1 WHERE id=p_id;
  PERFORM public.log_audit_write('wh_count_approve','wh_count',p_id::text,NULL,
    jsonb_build_object('movement_id',mid,'variance_lines',jsonb_array_length(lines)),NULL,NULL,p_reason);
  RETURN public.wh_count_json(p_id) || jsonb_build_object('movement_id',mid);
END $$;

DO $$
DECLARE r text; sig text;
BEGIN
  FOREACH sig IN ARRAY ARRAY['public.wh_count_json(uuid)','public.wh_counts_json()',
    'public.wh_count_start(uuid,boolean,numeric,text,text,text)',
    'public.wh_count_record(uuid,jsonb,text)','public.wh_count_approve(uuid,text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', sig);
    FOREACH r IN ARRAY ARRAY['sham_app','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO %I', sig, r);
      END IF;
    END LOOP;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', sig);
    END IF;
  END LOOP;
END $$;
SELECT public.tpl_sync_all();

-- DOM-22 repair: definer owner for every door; sham_app EXECUTE only for
-- entry doors (API/job-called), internal helpers stay owner-only.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = ANY (ARRAY['wh_count_approve','wh_count_json','wh_count_record','wh_count_start','wh_counts_json'])
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC', r.proname, r.args);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%I(%s) OWNER TO sham_definer', r.proname, r.args);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_definer', r.proname, r.args);
    END IF;
    IF r.proname = ANY (ARRAY['wh_count_json','wh_counts_json','wh_count_start','wh_count_record','wh_count_approve'])
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_app', r.proname, r.args);
    END IF;
  END LOOP;
END $$;
