-- 999625_rel18_register_links_typed_enforced (REL-18): every declared
-- register link gets a link_type; the 13 isolated registers and the
-- reference-like text fields are wired; enforce switches on only where the
-- orphan count is zero at install time; finance/warranty/permit links block
-- on target void. Non-register targets (asset, warehouse_serial, user,
-- company) are declared in register_field_targets because
-- register_links.target_register is a register foreign key.
-- Mirror: db/sql/999625_rel18_register_links_typed_enforced.sql (byte-identical).
-- Additive and idempotent; no row is deleted and no value is rewritten.
-- Union note: #4530 reports the enforce ratio only; it does not write
-- link_type, so this migration is the single writer of that column.
SELECT set_config('app.region_ids', '*', true);

ALTER TABLE public.register_links
  ADD COLUMN IF NOT EXISTS link_type text REFERENCES public.link_types (code)
    ON UPDATE CASCADE ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS target_kind text REFERENCES public.entity_kinds (kind)
    ON UPDATE CASCADE ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS integrity_mode text NOT NULL DEFAULT 'report',
  ADD COLUMN IF NOT EXISTS on_target_void text NOT NULL DEFAULT 'warn';
DO $$ BEGIN
  -- link_type already exists on main with the legacy cardinality check
  -- (one_many/many_one/parent_child); the typed catalogue replaces it, so
  -- drop that check and bind the column to link_types instead.
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.register_links'::regclass
             AND conname = 'register_links_link_type_check') THEN
    ALTER TABLE public.register_links DROP CONSTRAINT register_links_link_type_check;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.register_links'::regclass
                  AND conname = 'register_links_integrity_mode_check') THEN
    ALTER TABLE public.register_links ADD CONSTRAINT register_links_integrity_mode_check
      CHECK (integrity_mode IN ('report','refuse'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.register_links'::regclass
                  AND conname = 'register_links_on_target_void_check') THEN
    ALTER TABLE public.register_links ADD CONSTRAINT register_links_on_target_void_check
      CHECK (on_target_void IN ('warn','block'));
  END IF;
END $$;

-- Classification vocabulary for register-to-register links (Arabic + English).
INSERT INTO public.link_types (code, name_en, name_ar, from_kind, to_kind, source, sort_order) VALUES
  ('references',   'References',    'يشير إلى',     'register_record','register_record','register_field', 210),
  ('belongs_to',   'Belongs to',    'يتبع',         'register_record','register_record','register_field', 220),
  ('issued_under', 'Issued under',  'صادر بموجب',   'register_record','register_record','register_field', 230),
  ('supplied_by',  'Supplied by',   'مورّد من',     'register_record','register_record','register_field', 240),
  ('assigned_to',  'Assigned to',   'مسند إلى',     'register_record','register_record','register_field', 250),
  ('located_at',   'Located at',    'يقع في',       'register_record','register_record','register_field', 260),
  ('supersedes',   'Supersedes',    'يحل محل',      'register_record','register_record','register_field', 270),
  ('corrects',     'Corrects',      'يصحّح',        'register_record','register_record','register_field', 280)
ON CONFLICT (code) DO UPDATE SET name_en = EXCLUDED.name_en, name_ar = EXCLUDED.name_ar, is_active = true;

INSERT INTO public.link_types (code, name_en, name_ar, from_kind, to_kind, source, sort_order) VALUES
  ('one_many',     'One to many',    'واحد إلى كثير', 'register_record','register_record','register_field', 200),
  ('many_one',     'Many to one',    'كثير إلى واحد', 'register_record','register_record','register_field', 201),
  ('parent_child', 'Parent to child','أب إلى ابن',    'register_record','register_record','register_field', 202)
ON CONFLICT (code) DO NOTHING;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.register_links'::regclass
                  AND conname = 'register_links_link_type_fk') THEN
    ALTER TABLE public.register_links ADD CONSTRAINT register_links_link_type_fk
      FOREIGN KEY (link_type) REFERENCES public.link_types (code)
      ON UPDATE CASCADE ON DELETE RESTRICT;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.register_links'::regclass
                  AND conname = 'register_links_target_kind_fk') THEN
    ALTER TABLE public.register_links ADD CONSTRAINT register_links_target_kind_fk
      FOREIGN KEY (target_kind) REFERENCES public.entity_kinds (kind)
      ON UPDATE CASCADE ON DELETE RESTRICT;
  END IF;
END $$;

-- Type every existing declaration from its field/target names; the fallback
-- is the generic 'references', so no active link stays untyped.
UPDATE public.register_links k SET link_type = CASE
    WHEN k.field_code ~ '(supplier|vendor|contractor)' THEN 'supplied_by'
    WHEN k.field_code ~ '(assignee|assigned|owner|responsible)' THEN 'assigned_to'
    WHEN k.field_code ~ '(site|location|warehouse|store)' THEN 'located_at'
    WHEN k.field_code ~ '(contract|po_|order|procurement|agreement)' THEN 'issued_under'
    WHEN k.field_code ~ '(parent|programme|portfolio|project|batch)' THEN 'belongs_to'
    WHEN k.field_code ~ '(supersed|replac|previous|prior)' THEN 'supersedes'
    WHEN k.field_code ~ '(correct|ncr|capa|snag|defect)' THEN 'corrects'
    ELSE 'references' END
 WHERE k.link_type IS NULL;
UPDATE public.register_links SET target_kind = 'register_record' WHERE target_kind IS NULL;

-- Wire the isolated registers and the known reference fields. Guarded by
-- register_definitions on both ends; enforce starts off and is switched on
-- below only for orphan-free links.
INSERT INTO public.register_links
  (register_key, field_code, target_register, target_record_type, same_site,
   label_fields, enforce, sort_order, link_type, target_kind)
SELECT v.register_key, v.field_code, v.target_register, NULL, v.same_site,
       ARRAY['code','name']::text[], false, v.sort_order, v.link_type, 'register_record'
  FROM (VALUES
    ('ncr_capa',            'quality_record_id',     'quality',          true,  910, 'corrects'),
    ('ncr_capa',            'acceptance_test_id',    'acceptance_tests', true,  911, 'references'),
    ('site_leases',         'acquisition_id',        'acquisition',      false, 912, 'belongs_to'),
    ('site_leases',         'contractor_id',         'contractors',      false, 913, 'supplied_by'),
    ('snags',               'acceptance_test_id',    'acceptance_tests', true,  914, 'references'),
    ('snags',               'quality_record_id',     'quality',          true,  915, 'corrects'),
    ('invoices',            'supplier_record_id',    'contractors',      false, 916, 'supplied_by'),
    ('corrective_work_orders','procurement_id',      'procurement',      false, 917, 'issued_under'),
    ('corrective_work_orders','contract_record_id',  'contractors',      false, 918, 'issued_under'),
    ('permits_hse_acq',     'site_creation_id',      'site_creation',    true,  919, 'located_at'),
    ('permits_hse_om',      'site_creation_id',      'site_creation',    true,  920, 'located_at'),
    ('permits_hse_te',      'site_creation_id',      'site_creation',    true,  921, 'located_at'),
    ('procurement_hlc',     'procurement_id',        'procurement',      false, 922, 'issued_under'),
    ('quality_te',          'quality_record_id',     'quality',          true,  923, 'references'),
    ('site_creation',       'acquisition_id',        'acquisition',      false, 924, 'belongs_to'),
    ('approval_limits',     'contractor_id',         'contractors',      false, 925, 'references'),
    ('sms_connectors',      'calendar_connector_id', 'calendar_connectors', false, 927, 'belongs_to'),
    ('staff_competencies',  'contractor_id',         'contractors',      false, 928, 'assigned_to'),
    ('warranty_dlp',        'contractor_id',         'contractors',      false, 929, 'covered_by'),
    ('tools_equipment',     'warehouse_record_id',   'warehouse',        false, 930, 'located_at')
  ) v(register_key, field_code, target_register, same_site, sort_order, link_type)
 WHERE EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = v.register_key)
   AND EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = v.target_register)
   AND EXISTS (SELECT 1 FROM public.link_types t WHERE t.code = v.link_type)
ON CONFLICT (register_key, field_code) DO UPDATE
  SET link_type = coalesce(public.register_links.link_type, EXCLUDED.link_type),
      target_kind = coalesce(public.register_links.target_kind, EXCLUDED.target_kind);

-- Reference-like text fields whose target is not a register: declared with
-- their entity kind so the picker/mapping screen and the orphan report can
-- resolve them; exact unique backfill stays a mapping-screen action, no
-- value is guessed here.
CREATE TABLE IF NOT EXISTS public.register_field_targets (
  register_key text NOT NULL,
  field_code   text NOT NULL CHECK (field_code ~ '^[a-z][a-z0-9_]{0,40}$'),
  target_kind  text NOT NULL REFERENCES public.entity_kinds (kind)
                 ON UPDATE CASCADE ON DELETE RESTRICT,
  link_type    text NOT NULL REFERENCES public.link_types (code)
                 ON UPDATE CASCADE ON DELETE RESTRICT,
  integrity_mode text NOT NULL DEFAULT 'report' CHECK (integrity_mode IN ('report','refuse')),
  on_target_void text NOT NULL DEFAULT 'warn' CHECK (on_target_void IN ('warn','block')),
  is_active    boolean NOT NULL DEFAULT true,
  PRIMARY KEY (register_key, field_code)
);
ALTER TABLE public.register_field_targets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.register_field_targets FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
      AND tablename = 'register_field_targets' AND policyname = 'rls_seed_write') THEN
    CREATE POLICY rls_seed_write ON public.register_field_targets
      FOR ALL  TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
      AND tablename = 'register_field_targets' AND policyname = 'rls_select') THEN
    CREATE POLICY rls_select ON public.register_field_targets FOR SELECT  TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (true);
  END IF;
END $$;
REVOKE ALL ON public.register_field_targets FROM PUBLIC;
INSERT INTO public.register_field_targets (register_key, field_code, target_kind, link_type, on_target_void) VALUES
  ('invoices',              'supplier',       'company',          'supplied_by',  'block'),
  ('invoices',              'order_po_wo_no', 'register_record',  'issued_under', 'block'),
  ('warranty_dlp',          'serial_no',      'warehouse_serial', 'covered_by',   'block'),
  ('tools_equipment',       'serial_no',      'warehouse_serial', 'references',   'warn'),
  ('corrective_work_orders','po_no',          'register_record',  'issued_under', 'warn'),
  ('corrective_work_orders','contract_ref',   'contract',         'issued_under', 'warn'),
  ('corrective_work_orders','asset_id',       'asset',            'caused_by',    'warn'),
  ('staff_competencies',    'user_id',        'user',             'assigned_to',  'warn'),
  ('snags',                 'asset_id',       'asset',            'caused_by',    'warn'),
  ('permits_hse_om',        'asset_id',       'asset',            'references',   'block'),
  ('permits_hse_te',        'asset_id',       'asset',            'references',   'block'),
  ('permits_hse_acq',       'contractor_id',  'company',          'supplied_by',  'block'),
  ('site_leases',           'contract_ref',   'contract',         'issued_under', 'warn'),
  ('ncr_capa',              'asset_id',       'asset',            'caused_by',    'warn'),
  ('quality_te',            'serial_no',      'warehouse_serial', 'references',   'warn'),
  ('procurement_hlc',       'contract_ref',   'contract',         'issued_under', 'warn'),
  ('approval_limits',       'user_id',        'user',             'assigned_to',  'warn'),
  ('calendar_connectors',   'meeting_id',     'meeting',          'references',   'warn'),
  ('sms_connectors',        'user_id',        'user',             'assigned_to',  'warn'),
  ('site_creation',         'portfolio_id',   'portfolio',        'belongs_to',   'warn'),
  ('handover',              'batch_id',       'handover_batch',   'belongs_to',   'warn'),
  ('warehouse',             'serial_no',      'warehouse_serial', 'references',   'warn'),
  ('dismantle',             'asset_id',       'asset',            'references',   'warn'),
  ('issues',                'asset_id',       'asset',            'caused_by',    'warn'),
  ('quality',               'serial_no',      'warehouse_serial', 'references',   'warn')
ON CONFLICT (register_key, field_code) DO NOTHING;

-- Enforce only where orphan-free right now; historical orphans keep the
-- link in report mode and stay visible in register_link_orphans(). Only the
-- links wired by this migration (sort_order 910-930) are switched: a
-- pre-existing enforce=false is a deliberate per-register decision (draft
-- targets stay linkable, e.g. tenders/permits) and is never overridden here.
DO $$
DECLARE k record; orphans bigint; switched int := 0; held int := 0;
BEGIN
  FOR k IN SELECT * FROM public.register_links
            WHERE is_active AND sort_order BETWEEN 910 AND 930 LOOP
    SELECT count(*) INTO orphans
      FROM public.register_records r
     WHERE r.register_key = k.register_key AND r.is_current AND r.state <> 'voided'
       AND (r.data ->> k.field_code) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       AND NOT EXISTS (SELECT 1 FROM public.register_records t
                        WHERE t.register_key = k.target_register AND t.is_current
                          AND t.entity_id = (r.data ->> k.field_code)::uuid);
    IF orphans = 0 THEN
      UPDATE public.register_links
         SET enforce = true, integrity_mode = 'refuse'
       WHERE register_key = k.register_key AND field_code = k.field_code;
      switched := switched + 1;
    ELSE
      held := held + 1;
      RAISE NOTICE 'REL-18 %.% held in report mode: % orphan(s)', k.register_key, k.field_code, orphans;
    END IF;
  END LOOP;
  RAISE NOTICE 'REL-18 enforce: % orphan-free link(s) enforced, % held in report mode', switched, held;
END $$;

UPDATE public.register_links SET on_target_void = 'block'
 WHERE register_key ~ '(invoice|financial|warranty|permit)';
UPDATE public.register_field_targets SET on_target_void = 'block'
 WHERE register_key ~ '(invoice|financial|warranty|permit)';

CREATE OR REPLACE FUNCTION public.rel_register_link_health()
RETURNS TABLE (active_links bigint, untyped bigint, enforced bigint, report_mode bigint,
               field_targets bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT (SELECT count(*) FROM public.register_links WHERE is_active),
         (SELECT count(*) FROM public.register_links WHERE is_active AND link_type IS NULL),
         (SELECT count(*) FROM public.register_links WHERE is_active AND enforce),
         (SELECT count(*) FROM public.register_links WHERE is_active AND NOT enforce),
         (SELECT count(*) FROM public.register_field_targets WHERE is_active)
$$;
REVOKE ALL ON FUNCTION public.rel_register_link_health() FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.rel_register_link_health() TO sham_app;
    GRANT SELECT ON public.register_field_targets TO sham_app;
  END IF;
END $$;

DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM public.register_links WHERE is_active AND link_type IS NULL;
  IF n <> 0 THEN RAISE EXCEPTION 'REL-18: % active register link(s) still untyped', n; END IF;
END $$;
