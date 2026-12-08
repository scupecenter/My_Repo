-- 9340_report_delivery_fixes (contract 0.15.9340): Report Center replay order, delivery cascade and purge grant (#3474).
-- Mirror: db/sql/9340_report_delivery_fixes.sql (kept byte-identical).
-- Depends on 8617, 8619, 8621 (report_deliveries), 8622 (report_schedules) and 8633 (report_delivery_purge).
--
-- WHY. 8619 sorts before 8621/8622 but referenced what they create: report_delivery_contacts carries a foreign key to
-- report_deliveries (8621), and the schedule contacts part alters report_schedules and patches report_schedule_json /
-- report_schedule_save (8622), so a fresh replay of the migrations in number order failed at 8619. Two more:
-- report_schedules.last_delivery_id had no ON DELETE action, so the purge could not delete a delivery a schedule
-- points at; and 8633 granted report_delivery_purge() to pmis_definer only, while the daily purge job runs as
-- pmis_app, so the purge never ran.
--
-- WHAT THIS CHANGES. The parts of 8619 that need 8621/8622 move here: the report_delivery_contacts table (with its
-- foreign key), the report_schedules.contact_ids column, the report_schedule_json / report_schedule_save /
-- report_delivery_list patches (unchanged, anchor checks kept), the data_reset_plan row and the table ownership and
-- grants. last_delivery_id re-adds its foreign key ON UPDATE CASCADE ON DELETE SET NULL (a removed schedule keeps
-- its runs; a purged delivery clears the pointer). report_delivery_purge() is granted to pmis_app. No new kind of
-- table, no data written.

SELECT set_config('app.region_ids', '*', true);

-- 2. the delivery log of the contacts -------------------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS report_delivery_contacts (
  delivery_id  uuid NOT NULL REFERENCES report_deliveries (id) ON UPDATE CASCADE ON DELETE CASCADE,
  contact_id   uuid NOT NULL REFERENCES company_contacts (id) ON UPDATE CASCADE,
  contact_name text NOT NULL,
  company_name text NOT NULL,
  email        text NOT NULL,
  status       text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'skipped', 'failed')),
  mail_id      text,
  error        text CHECK (error IS NULL OR char_length(error) <= 300),
  updated_at   timestamptz(6) NOT NULL DEFAULT now(),
  PRIMARY KEY (delivery_id, contact_id)
);
COMMENT ON TABLE report_delivery_contacts IS 'Report Center delivery log of company contacts (contract 0.15.9340): one row per contact with the address as it was when the notice was queued. Door table.';
ALTER TABLE report_delivery_contacts ENABLE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'report_delivery_contacts' AND policyname = 'report_delivery_contacts_door') THEN
    CREATE POLICY report_delivery_contacts_door ON report_delivery_contacts FOR ALL TO pmis_definer USING (true) WITH CHECK (true);
  END IF;
END $$;

-- 3. schedules: the contacts of a schedule, and the delivery log shows them -------------------------------------------------------------------------------------
ALTER TABLE report_schedules ADD COLUMN IF NOT EXISTS contact_ids uuid[] NOT NULL DEFAULT '{}' CHECK (cardinality(contact_ids) <= 20);

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.report_schedule_json(public.report_schedules)'::regprocedure);
  IF position('contact_ids' IN def) = 0 THEN
    IF position('''recipients'', to_jsonb(s.recipients),' IN def) = 0 THEN RAISE EXCEPTION 'report_schedule_json: the recipients anchor was not found'; END IF;
    EXECUTE replace(def, '''recipients'', to_jsonb(s.recipients),', '''recipients'', to_jsonb(s.recipients), ''contact_ids'', to_jsonb(s.contact_ids),');
  END IF;

  def := pg_get_functiondef('public.report_schedule_save(jsonb)'::regprocedure);
  IF position('contact_ids' IN def) = 0 THEN
    IF position('r uuid[]; bad int;' IN def) = 0 OR position('  IF p_item ? ''id'' THEN' IN def) = 0 OR position('recipients = r,' IN def) = 0
       OR position('(owner_id, name, report_key, params, recipients, note,' IN def) = 0 OR position('''{}''::jsonb), r, nullif' IN def) = 0 THEN
      RAISE EXCEPTION 'report_schedule_save: an anchor was not found';
    END IF;
    def := replace(def, 'r uuid[]; bad int;', 'r uuid[]; cids uuid[]; bad int;');
    def := replace(def, '  IF p_item ? ''id'' THEN',
      '  SELECT coalesce(array_agg(DISTINCT x::uuid), ''{}'') INTO cids FROM jsonb_array_elements_text(coalesce(p_item -> ''contact_ids'', ''[]''::jsonb)) x;' || chr(10) ||
      '  IF cardinality(cids) > 20 OR (SELECT count(*) FROM public.company_contacts c JOIN public.external_parties p ON p.id = c.party_id AND p.is_active WHERE c.id = ANY (cids) AND c.is_active AND c.email IS NOT NULL) <> cardinality(cids) THEN' || chr(10) ||
      '    PERFORM public.wf_err(''validation_failed'', jsonb_build_object(''errors'', public.reg_err_item(''/contact_ids'', ''invalid'', ''Up to 20 active contacts with an email address, of active companies.'')));' || chr(10) ||
      '  END IF;' || chr(10) || '  IF p_item ? ''id'' THEN');
    def := replace(def, 'recipients = r,', 'recipients = r, contact_ids = cids,');
    def := replace(def, '(owner_id, name, report_key, params, recipients, note,', '(owner_id, name, report_key, params, recipients, contact_ids, note,');
    def := replace(def, '''{}''::jsonb), r, nullif', '''{}''::jsonb), r, cids, nullif');
    EXECUTE def;
  END IF;

  def := pg_get_functiondef('public.report_delivery_list(integer)'::regprocedure);
  IF position('report_delivery_contacts' IN def) = 0 THEN
    IF position('WHERE rr.delivery_id = d.id), ''[]''::jsonb)) AS j' IN def) = 0 THEN RAISE EXCEPTION 'report_delivery_list: the recipients anchor was not found'; END IF;
    EXECUTE replace(def, 'WHERE rr.delivery_id = d.id), ''[]''::jsonb)) AS j',
      'WHERE rr.delivery_id = d.id), ''[]''::jsonb),' || chr(10) ||
      '        ''contacts'', coalesce((SELECT jsonb_agg(jsonb_build_object(''contact_id'', dc.contact_id, ''name'', dc.contact_name, ''company'', dc.company_name, ''status'', dc.status, ''error'', dc.error) ORDER BY dc.company_name, dc.contact_name)' || chr(10) ||
      '          FROM public.report_delivery_contacts dc WHERE dc.delivery_id = d.id), ''[]''::jsonb)) AS j');
  END IF;
END $$;

-- data reset: KEEP (the log of what was sent), patched in place (0361 pattern)
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''report_delivery_contacts''' IN def) = 0 THEN
    IF position('''report_deliveries''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the report_deliveries anchor was not found (8621 first)'; END IF;
    EXECUTE replace(def, '''report_deliveries''', '''report_deliveries'', ''report_delivery_contacts''');
  END IF;
END $$;

ALTER TABLE public.report_delivery_contacts OWNER TO pmis_definer;
REVOKE ALL ON public.report_delivery_contacts FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON public.report_delivery_contacts TO pmis_definer;
GRANT SELECT, UPDATE ON public.report_delivery_contacts TO pmis_reset_owner;

-- A purged delivery clears the schedule's pointer instead of blocking the delete (8622: the foreign key had no ON DELETE action).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.report_schedules'::regclass
             AND conname = 'report_schedules_last_delivery_id_fkey' AND confdeltype <> 'n') THEN
    ALTER TABLE public.report_schedules DROP CONSTRAINT report_schedules_last_delivery_id_fkey;
    ALTER TABLE public.report_schedules ADD CONSTRAINT report_schedules_last_delivery_id_fkey
      FOREIGN KEY (last_delivery_id) REFERENCES public.report_deliveries (id) ON UPDATE CASCADE ON DELETE SET NULL;
  END IF;
END $$;

-- The daily purge job runs as pmis_app; 8633 granted report_delivery_purge() to pmis_definer only, so the purge never ran.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION report_delivery_purge() TO pmis_app;
  END IF;
END $$;
