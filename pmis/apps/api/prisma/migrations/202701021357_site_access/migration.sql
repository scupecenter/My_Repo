-- 202701021357_site_access: Site Access Register register. Additive only: no existing table, function, grant or permission changes.
-- Mirror: db/sql/202701021357_site_access.sql (kept identical to prisma/migrations/202701021357_site_access/migration.sql).
-- Governed register: approval levels, audit, region scope and Matrix permissions come from the register engine.
-- No grant is seeded (no permission widening); external activation stays off by default (no external channel is created).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('AccessPermitStatus', 'Entry permit status', 'حالة تصريح الدخول', false, 'pending', false, 'Entry permit status list for site_access (Settings > Dropdown lists).'),
  ('KeyCustody', 'Key custody', 'حيازة المفتاح', false, 'pending', false, 'Key custody list for site_access (Settings > Dropdown lists).'),
  ('EscortRule', 'Escort rule', 'قاعدة المرافقة', false, 'pending', false, 'Escort rule list for site_access (Settings > Dropdown lists).'),
  ('AccessMethod', 'Access method', 'طريقة الدخول', false, 'pending', false, 'Access method list for site_access (Settings > Dropdown lists).'),
  ('HolderType', 'Permit holder type', 'نوع حامل التصريح', false, 'pending', false, 'Permit holder type list for site_access (Settings > Dropdown lists).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('AccessPermitStatus', 'Requested', 'Requested', 'مطلوب', 10),
  ('AccessPermitStatus', 'Approved', 'Approved', 'معتمد', 20),
  ('AccessPermitStatus', 'Active', 'Active', 'ساري', 30),
  ('AccessPermitStatus', 'Expired', 'Expired', 'منتهي', 40),
  ('AccessPermitStatus', 'Revoked', 'Revoked', 'ملغي', 50),
  ('AccessPermitStatus', 'Returned', 'Returned / closed', 'مُعاد / مغلق', 60),
  ('KeyCustody', 'InBox', 'In key box', 'في صندوق المفاتيح', 10),
  ('KeyCustody', 'CheckedOut', 'Checked out', 'مُسلَّم', 20),
  ('KeyCustody', 'Returned', 'Returned', 'مُعاد', 30),
  ('KeyCustody', 'Lost', 'Lost', 'مفقود', 40),
  ('EscortRule', 'None', 'No escort', 'بدون مرافقة', 10),
  ('EscortRule', 'EscortRequired', 'Escort required', 'مرافقة مطلوبة', 20),
  ('EscortRule', 'AuthorizedOnly', 'Authorized persons only', 'المخولون فقط', 30),
  ('AccessMethod', 'KeyBox', 'Key box', 'صندوق مفاتيح', 10),
  ('AccessMethod', 'Padlock', 'Padlock', 'قفل', 20),
  ('AccessMethod', 'SmartLock', 'Smart lock', 'قفل ذكي', 30),
  ('AccessMethod', 'Guard', 'Guard / gate', 'حارس / بوابة', 40),
  ('AccessMethod', 'Other', 'Other', 'أخرى', 50),
  ('HolderType', 'Staff', 'Staff', 'موظف', 10),
  ('HolderType', 'Contractor', 'Contractor', 'مقاول', 20),
  ('HolderType', 'Visitor', 'Visitor', 'زائر', 30),
  ('HolderType', 'Authority', 'Authority', 'جهة رسمية', 40)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_definitions (register_key, name_en, name_ar, module_key, kind, site_scoped, multiple_per_site, record_types, approval_levels, rules, enabled, sort_order) VALUES
  ('site_access', 'Site Access Register', 'سجل دخول المواقع', 'site_access', 'register', true, true, ARRAY[]::text[], 2, '{}'::jsonb, true, 8101)
ON CONFLICT (register_key) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('site_access', 'permit_no', 'Permit No.', 'رقم التصريح', 'text', true, false, false, NULL, true, 'Permit', 10, NULL),
  ('site_access', 'holder_name', 'Holder Name', 'اسم الحامل', 'text', true, false, false, NULL, true, 'Permit', 20, NULL),
  ('site_access', 'holder_type', 'Holder Type', 'نوع الحامل', 'list_code', true, false, false, NULL, true, 'Permit', 30, 'HolderType'),
  ('site_access', 'permit_status', 'Permit Status', 'حالة التصريح', 'list_code', true, false, false, NULL, true, 'Permit', 40, 'AccessPermitStatus'),
  ('site_access', 'valid_from', 'Valid From', 'ساري من', 'date', true, false, false, NULL, true, 'Permit', 50, NULL),
  ('site_access', 'valid_to', 'Valid To / Expiry', 'ساري حتى / الانتهاء', 'date', true, false, false, NULL, true, 'Permit', 60, NULL),
  ('site_access', 'access_method', 'Access Method', 'طريقة الدخول', 'list_code', true, false, false, NULL, true, 'Access', 70, 'AccessMethod'),
  ('site_access', 'key_box_ref', 'Key Box Ref.', 'مرجع صندوق المفاتيح', 'text', false, false, false, NULL, true, 'Access', 80, NULL),
  ('site_access', 'lock_code_ref', 'Lock Code Reference (ciphertext record only, never plaintext)', 'مرجع رمز القفل (سجل مشفر فقط، لا نص صريح أبدا)', 'text', false, false, false, NULL, false, 'Access', 90, NULL),
  ('site_access', 'access_instructions', 'Access Instructions', 'تعليمات الدخول', 'text', false, false, false, NULL, false, 'Access', 100, NULL),
  ('site_access', 'escort_rule', 'Escort Rule', 'قاعدة المرافقة', 'list_code', true, false, false, NULL, true, 'Access', 110, 'EscortRule'),
  ('site_access', 'key_custody', 'Key Custody', 'حيازة المفتاح', 'list_code', false, false, false, NULL, true, 'Custody', 120, 'KeyCustody'),
  ('site_access', 'checked_out_date', 'Checked Out Date', 'تاريخ التسليم', 'date', false, false, false, NULL, false, 'Custody', 130, NULL),
  ('site_access', 'returned_date', 'Returned Date', 'تاريخ الإعادة', 'date', false, false, false, NULL, false, 'Custody', 140, NULL),
  ('site_access', 'alert_lead_days', 'Expiry Alert Lead Days', 'أيام تنبيه الانتهاء', 'number', false, false, false, NULL, false, 'Custody', 150, NULL),
  ('site_access', 'contractor_record_id', 'Contractor', 'المقاول', 'text', false, false, false, NULL, true, 'Links', 160, NULL),
  ('site_access', 'person_ref', 'Person Ref.', 'مرجع الشخص', 'text', false, false, false, NULL, false, 'Links', 170, NULL),
  ('site_access', 'remark', 'Remark', 'ملاحظات', 'text', false, false, false, NULL, false, 'Remark', 180, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('site_access', 'Permit', 'التصريح', 10),
    ('site_access', 'Access', 'الدخول', 20),
    ('site_access', 'Custody', 'الحيازة', 30),
    ('site_access', 'Links', 'الروابط', 40),
    ('site_access', 'Remark', 'ملاحظة', 50)) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO template_definitions (template_id, name, name_ar, target_entity, kind, register_key, module_key, custom_entity, match_keys, sort_order)
SELECT 'TPL-SITE-ACCESS', r.name_en, r.name_ar, r.register_key, 'register', r.register_key, r.module_key, NULL, '[["permit_no"]]'::jsonb, r.sort_order
FROM register_definitions r WHERE r.register_key = 'site_access'
ON CONFLICT (template_id) DO NOTHING;
SELECT tpl_sync_all();

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in)
VALUES ('site_access', 'registers', 8101, '9471')
ON CONFLICT (key) DO NOTHING;

-- Declared links (enforce = false until the orphan check, like the older links); skipped if the target is not installed.
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('site_access', 'contractor_record_id', 'contractors', NULL, false, ARRAY['contractor_name', 'team_name'], false, 500)) AS v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

DO $$
DECLARE def text;
  add text := E'\n    (''site_access'', ''registers'', ''project'', 8101, ''Site Access Register'', ''سجل دخول المواقع'', ''{sites}''::text[]),';
BEGIN
  def := pg_get_functiondef('public.data_reset_parts()'::regprocedure);
  IF position('''site_access''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_parts() has no tools_equipment row to patch'; END IF;
    EXECUTE regexp_replace(def, E'(\\n    \\(''tools_equipment'',[^\\n]*)', E'\\1' || add);
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_register_part(text)'::regprocedure);
  IF position('''site_access''' IN def) = 0 THEN
    IF position('''tools_equipment''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_register_part() has no tools_equipment key to patch'; END IF;
    EXECUTE regexp_replace(def, '''tools_equipment''', '''tools_equipment'', ''site_access''');
  END IF;
END $$;

UPDATE settings
   SET value = jsonb_set(value, '{registers,site_access}', '{"field": "valid_to", "lead_days": [30, 14, 7, 1]}'::jsonb, true)
 WHERE key = 'expiry.radar' AND jsonb_typeof(value -> 'registers') = 'object' AND NOT (value -> 'registers' ? 'site_access');

-- Lock codes are never stored in plaintext and never in register data: only ciphertext in this closed table,
-- written/read through SECURITY DEFINER doors owned by the definer role. RLS is enabled with no sham_app policy
-- (closed to the app role) and app_grants.sql revokes the blanket grant, so the blanket grant cannot reopen it.
CREATE TABLE IF NOT EXISTS public.site_access_secrets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  record_ref text NOT NULL,
  ciphertext text NOT NULL,
  key_version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  rotated_at timestamptz
);
ALTER TABLE public.site_access_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_access_secrets FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.site_access_secrets FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE ALL ON public.site_access_secrets FROM sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE ALL ON public.site_access_secrets FROM sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    DROP POLICY IF EXISTS rls_definer ON public.site_access_secrets;
    CREATE POLICY rls_definer ON public.site_access_secrets FOR ALL TO sham_definer USING (true) WITH CHECK (true);
  END IF;
END $$;

-- Lock-code ciphertext path (completeness): the closed table above is written and read only
-- through the SECURITY DEFINER doors below. The plaintext lock code never reaches the server:
-- the caller sends ciphertext only (format v<version>:<base64>), it is stored as sent, and the
-- audit rows carry the record reference and key version only, never the ciphertext or plaintext.
-- Settings-gated: site_access.lock_codes {enabled:false, max_ciphertext_chars, version} is off by
-- default and edited in Settings > Security > Locks (admin.settings, reason, If-Match, audit).
-- Permission: the register grant decides in the database (edit to write, view to read, region
-- scope from the record); the API also requires a step-up before either door is called.
INSERT INTO settings (key, value, description, updated_at)
VALUES ('site_access.lock_codes',
  '{"enabled": false, "max_ciphertext_chars": 4096, "version": 0}'::jsonb,
  'Site Access lock-code ciphertext (9471): write/read doors for site_access_secrets. Off by default; plaintext is never stored or logged.', now())
ON CONFLICT (key) DO NOTHING;

CREATE UNIQUE INDEX IF NOT EXISTS site_access_secrets_record_ref_key
  ON public.site_access_secrets (record_ref);

CREATE OR REPLACE FUNCTION site_access_lock_codes_policy() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT value FROM public.settings WHERE key = 'site_access.lock_codes'), '{}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION site_access_lock_codes_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; v jsonb;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'site access lock codes: System Admin or a delegation covering admin.settings required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'site_access.lock_codes';
  v := coalesce(s.value, '{}'::jsonb);
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'max_ciphertext_chars', coalesce((v ->> 'max_ciphertext_chars')::integer, 4096),
    'version', coalesce((v ->> 'version')::integer, 0))
    || CASE WHEN s.key IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('updated_at', s.updated_at) END
    || CASE WHEN s.updated_by IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('updated_by', public.wfe_user_ref(s.updated_by)) END;
END $$;

CREATE OR REPLACE FUNCTION admin_set_site_access_lock_codes(p_body jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; errs jsonb := '[]'::jsonb; k text; x jsonb; before jsonb; after jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  cur := public.site_access_lock_codes_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.') || '[]'::jsonb));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_body) LOOP
    x := p_body -> k;
    IF k = 'enabled' THEN
      IF jsonb_typeof(x) <> 'boolean' THEN errs := errs || public.reg_err_item('/enabled', 'invalid', 'true or false.'); END IF;
    ELSIF k = 'max_ciphertext_chars' THEN
      IF jsonb_typeof(x) <> 'number' OR (x #>> '{}') !~ '^[0-9]+$' OR (x #>> '{}')::integer NOT BETWEEN 64 AND 16384 THEN
        errs := errs || public.reg_err_item('/max_ciphertext_chars', 'invalid', 'A whole number from 64 to 16384.'); END IF;
    ELSE
      errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.');
    END IF;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := cur - 'updated_at' - 'updated_by';
  after := before || p_body || jsonb_build_object('version', (cur ->> 'version')::integer + 1);
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('site_access.lock_codes', after, 'Site Access lock-code ciphertext (9471): write/read doors for site_access_secrets. Off by default; plaintext is never stored or logged.', public.app_actor(), clock_timestamp())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  PERFORM public.log_audit_write('site_access_lock_codes_update', 'setting', 'site_access.lock_codes', before, after, btrim(p_reason));
  RETURN public.site_access_lock_codes_json();
END $$;

-- Shared gate for the two record doors: signed-in actor, setting on, record visible, register grant.
CREATE OR REPLACE FUNCTION site_access_lock_code_record(p_record uuid, p_action text) RETURNS public.register_records
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rec public.register_records%ROWTYPE; pol jsonb := public.site_access_lock_codes_policy();
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce((pol ->> 'enabled')::boolean, false) THEN
    RAISE EXCEPTION 'site access lock codes are switched off' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO rec FROM public.register_records WHERE id = p_record AND register_key = 'site_access';
  IF NOT FOUND OR NOT public.app_region_check(rec.region_id) THEN
    RAISE EXCEPTION 'the record does not exist or is not visible to you' USING ERRCODE = 'no_data_found';
  END IF;
  PERFORM public.reg_require_grant('site_access', rec.region_id, p_action);
  RETURN rec;
END $$;

CREATE OR REPLACE FUNCTION site_access_lock_code_set(p_record uuid, p_ciphertext text, p_key_version integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rec public.register_records%ROWTYPE; pol jsonb := public.site_access_lock_codes_policy();
  max_chars integer := coalesce((pol ->> 'max_ciphertext_chars')::integer, 4096);
  existed boolean; out_row public.site_access_secrets%ROWTYPE;
BEGIN
  rec := public.site_access_lock_code_record(p_record, 'edit');
  PERFORM public.calc_require_reason(p_reason);
  IF p_key_version IS NULL OR p_key_version < 1 OR p_key_version > 1000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/key_version', 'invalid', 'A whole number from 1 to 1000.') || '[]'::jsonb));
  END IF;
  IF p_ciphertext IS NULL OR length(p_ciphertext) > max_chars
     OR p_ciphertext !~ ('^v' || p_key_version::text || ':[A-Za-z0-9+/=_-]{16,}$') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/ciphertext', 'invalid', 'Ciphertext only, as v<key_version>:<base64>; never the plaintext lock code.') || '[]'::jsonb));
  END IF;
  SELECT EXISTS (SELECT 1 FROM public.site_access_secrets WHERE record_ref = rec.id::text) INTO existed;
  INSERT INTO public.site_access_secrets (record_ref, ciphertext, key_version)
  VALUES (rec.id::text, p_ciphertext, p_key_version)
  ON CONFLICT (record_ref) DO UPDATE
    SET ciphertext = EXCLUDED.ciphertext, key_version = EXCLUDED.key_version, rotated_at = clock_timestamp()
  RETURNING * INTO out_row;
  PERFORM public.log_audit_write('site_access_lock_code_set', 'register_record', rec.id::text,
    jsonb_build_object('present', existed),
    jsonb_build_object('present', true, 'key_version', out_row.key_version), btrim(p_reason));
  RETURN jsonb_build_object('record_id', rec.id, 'present', true, 'key_version', out_row.key_version,
    'created_at', out_row.created_at, 'rotated_at', out_row.rotated_at);
END $$;

CREATE OR REPLACE FUNCTION site_access_lock_code_get(p_record uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rec public.register_records%ROWTYPE; sec public.site_access_secrets%ROWTYPE;
BEGIN
  rec := public.site_access_lock_code_record(p_record, 'view');
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO sec FROM public.site_access_secrets WHERE record_ref = rec.id::text;
  PERFORM public.log_audit_write('site_access_lock_code_read', 'register_record', rec.id::text,
    NULL::jsonb, jsonb_build_object('present', sec.id IS NOT NULL, 'key_version', sec.key_version), btrim(p_reason));
  IF sec.id IS NULL THEN
    RETURN jsonb_build_object('record_id', rec.id, 'present', false);
  END IF;
  RETURN jsonb_build_object('record_id', rec.id, 'present', true, 'ciphertext', sec.ciphertext,
    'key_version', sec.key_version, 'created_at', sec.created_at, 'rotated_at', sec.rotated_at);
END $$;

GRANT SELECT, INSERT, UPDATE ON public.site_access_secrets TO sham_definer;
GRANT SELECT ON public.register_records, public.settings TO sham_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['site_access_lock_codes_policy()', 'site_access_lock_codes_json()',
      'admin_set_site_access_lock_codes(jsonb,text,integer)', 'site_access_lock_code_record(uuid,text)',
      'site_access_lock_code_set(uuid,text,integer,text)', 'site_access_lock_code_get(uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION site_access_lock_codes_json(), admin_set_site_access_lock_codes(jsonb, text, integer),
      site_access_lock_code_set(uuid, text, integer, text), site_access_lock_code_get(uuid, text) TO sham_app;
    REVOKE ALL ON FUNCTION site_access_lock_codes_policy(), site_access_lock_code_record(uuid, text) FROM sham_app;
    REVOKE ALL ON public.site_access_secrets FROM sham_app;
  END IF;
END $$;

-- Data-reset coverage for the closed ciphertext table (audit fix): site_access_secrets is project
-- data of the site_access register part, so data_reset_plan() gets a delete row for it (patched in
-- place, idempotently, 5067 pattern) and the reset owner gets SELECT, DELETE on it. The row follows
-- its register record (record_ref = register_records.id as text), like the 0370 satellite rows: a
-- narrowed reset that keeps the record keeps its ciphertext. pmis_reset_owner is BYPASSRLS (0146),
-- so the closed RLS table needs no policy for the reset.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''site_access_secrets''' IN def) = 0 THEN
    IF position('(''snag_photos'', ''delete'', ''quality'', ''ARRAY[''''quality'''']''),' IN def) = 0 THEN
      RAISE EXCEPTION 'data_reset_plan: the snag_photos row was not found';
    END IF;
    def := replace(def, '(''snag_photos'', ''delete'', ''quality'', ''ARRAY[''''quality'''']''),',
      '(''snag_photos'', ''delete'', ''quality'', ''ARRAY[''''quality'''']''), (''site_access_secrets'', ''delete'', ''site_access'', ''coalesce((SELECT x.parts FROM pg_temp.reset_rec x WHERE x.id::text = t.record_ref), CASE WHEN public.data_reset_narrow() IS NULL THEN ARRAY[''''site_access''''] ELSE ''''{}''''::text[] END)''),');
    EXECUTE def;
  END IF;
END $$;

-- The delete order of data_reset_core lists every table once, children before parents (0152). site_access_secrets
-- follows its register record (record_ref = register_records.id as text), so it goes before register_records,
-- next to snag_photos, the other record satellite in the order. Patched in place on the stored function text
-- (0477 pattern), idempotently; data_reset_core has two overloads and only the one with the table list carries
-- the anchor. Without this the plan coverage check (0152) stops every reset with
-- "tables without a place in the delete order of data_reset_core: site_access_secrets".
DO $$
DECLARE r record; def text; marker text := '''snag_photos'', ''notifications'','; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('''site_access_secrets''' IN def) > 0 THEN
      found := true;
    ELSIF position(marker IN def) > 0 THEN
      EXECUTE replace(def, marker, '''snag_photos'', ''site_access_secrets'', ''notifications'',');
      found := true;
    END IF;
  END LOOP;
  IF NOT found THEN RAISE EXCEPTION 'data_reset_core: the snag_photos delete-order anchor was not found'; END IF;
END $$;

GRANT SELECT, DELETE ON public.site_access_secrets TO pmis_reset_owner;
