-- 8857: the company brand value is 'sham' and the delay party value is 'sham'.
--
-- End state:
--   * users.ui_brand is one of current, sham, executive, field, obsidian, sahara (null = the organization default).
--   * settings ui.identity default_brand is one of the same values.
--   * task_delay_periods.party is one of gecol, hlc, client, contractor, external, sham.
--   * register_fields labels name the Sham owner teams.
-- Mirror: db/sql/8857_sham_brand_delay_party.sql (kept identical to this file).

SELECT set_config('app.region_ids', '*', true);

-- Migration role.
DO $$
BEGIN
  IF NOT public.app_is_seeding() THEN
    RAISE EXCEPTION '8857: run as the migration role (member of pmis_migrator): the users backstop and the settings guard refuse any other writer';
  END IF;
END $$;

-- users.ui_brand value list.
ALTER TABLE users DROP CONSTRAINT users_ui_brand_check;
-- task_delay_periods.party value list.
DO $$
DECLARE cname text;
BEGIN
  SELECT conname INTO cname FROM pg_constraint
   WHERE conrelid = 'public.task_delay_periods'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%aljeel%';
  IF cname IS NULL THEN RAISE EXCEPTION '8857: no task_delay_periods CHECK holding the old value was found'; END IF;
  EXECUTE format('ALTER TABLE task_delay_periods DROP CONSTRAINT %I', cname);
END $$;

-- Live rows.
UPDATE users SET ui_brand = 'sham', updated_at = now() WHERE ui_brand = 'aljeel';

UPDATE settings SET value = jsonb_set(value, '{default_brand}', '"sham"'::jsonb), updated_at = now()
 WHERE key = 'ui.identity' AND value ->> 'default_brand' = 'aljeel';
UPDATE settings SET description = replace(description, 'current|aljeel|executive|field', 'current|sham|executive|field'), updated_at = now()
 WHERE key = 'ui.identity' AND description LIKE '%aljeel%';

ALTER TABLE task_delay_periods DISABLE TRIGGER task_delay_periods_frozen;
UPDATE task_delay_periods SET party = 'sham' WHERE party = 'aljeel';
ALTER TABLE task_delay_periods ENABLE TRIGGER task_delay_periods_frozen;

-- register_fields labels.
UPDATE register_fields SET label_en = 'Issue Owner (Sham)'
 WHERE register_key = 'issues' AND code = 'owner_user' AND label_en = 'Issue Owner (Aljeel)';
UPDATE register_fields SET label_en = 'Team Owner / Lead (Sham)'
 WHERE register_key = 'contractors' AND code = 'team_lead_user' AND label_en = 'Team Owner / Lead (Aljeel)';
UPDATE register_fields SET label_ar = 'مسؤول الفريق (شام)'
 WHERE register_key = 'contractors' AND code = 'team_lead_user' AND label_ar = 'مسؤول الفريق (الجيل)';

-- Value lists.
ALTER TABLE users ADD CONSTRAINT users_ui_brand_check
  CHECK (ui_brand IS NULL OR ui_brand IN ('current', 'sham', 'executive', 'field', 'obsidian', 'sahara'));
ALTER TABLE task_delay_periods ADD CONSTRAINT task_delay_periods_party_check
  CHECK (party IN ('gecol', 'hlc', 'client', 'contractor', 'external', 'sham'));

-- ui_brands().
CREATE OR REPLACE FUNCTION ui_brands() RETURNS text[]
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT ARRAY['current', 'sham', 'executive', 'field', 'obsidian', 'sahara']::text[]
$$;

-- delay_period_propose().
CREATE OR REPLACE FUNCTION delay_period_propose(p_task uuid, p_from date, p_to date, p_party text, p_external uuid, p_reason text, p_evidence text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); t record; errs jsonb := '[]'::jsonb; r public.task_delay_periods%ROWTYPE;
BEGIN
  IF a IS NULL THEN RAISE EXCEPTION 'delay periods: sign in first' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT ti.id, ti.site_id, ti.region_id INTO t FROM public.task_instances ti WHERE ti.id = p_task FOR UPDATE;
  IF NOT FOUND OR NOT public.app_region_check(t.region_id) THEN PERFORM public.calc_err('not_found', jsonb_build_object('detail', 'The task does not exist or is not visible to you.')); END IF;
  IF NOT public.delay_period_can_propose(p_task) THEN
    RAISE EXCEPTION 'delay periods: L1 or L2 of the task, a System Admin or a holder of dashboard.delay edit proposes them' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_from IS NULL THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/from_date', 'code', 'required', 'message', 'From is required.')); END IF;
  IF p_to IS NULL THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/to_date', 'code', 'required', 'message', 'To is required.')); END IF;
  IF p_from IS NOT NULL AND p_to IS NOT NULL AND p_from > p_to THEN
    errs := errs || jsonb_build_array(jsonb_build_object('path', '/to_date', 'code', 'before_from', 'message', 'To is on or after From.'));
  END IF;
  IF p_party IS NULL OR p_party NOT IN ('gecol', 'hlc', 'client', 'contractor', 'external', 'sham') THEN
    errs := errs || jsonb_build_array(jsonb_build_object('path', '/party', 'code', 'invalid', 'message', 'The party is gecol, hlc, client, contractor, external or sham.'));
  END IF;
  IF p_external IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.external_parties ep WHERE ep.id = p_external) THEN
    errs := errs || jsonb_build_array(jsonb_build_object('path', '/external_party_id', 'code', 'unknown', 'message', 'There is no such external party.'));
  END IF;
  IF p_evidence IS NOT NULL AND char_length(p_evidence) > 2000 THEN
    errs := errs || jsonb_build_array(jsonb_build_object('path', '/evidence', 'code', 'too_long', 'message', 'The evidence is at most 2000 characters.'));
  END IF;
  IF jsonb_array_length(errs) = 0 AND EXISTS (SELECT 1 FROM public.task_delay_periods x WHERE x.task_id = p_task AND x.voided_at IS NULL AND x.status IN ('proposed', 'approved')
                                               AND daterange(x.from_date, x.to_date, '[]') && daterange(p_from, p_to, '[]')) THEN
    errs := errs || jsonb_build_array(jsonb_build_object('path', '/from_date', 'code', 'period_overlap', 'message', 'The period overlaps another period of this task.'));
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.calc_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  INSERT INTO public.task_delay_periods (task_id, site_id, region_id, from_date, to_date, party, external_party_id, reason, evidence, created_by, status)
  VALUES (p_task, t.site_id, t.region_id, p_from, p_to, p_party, p_external, btrim(p_reason), nullif(btrim(coalesce(p_evidence, '')), ''), a, 'proposed') RETURNING * INTO r;
  PERFORM public.log_audit_write('delay_period.proposed', 'task_delay_period', r.id::text, NULL, public.delay_period_json(r), btrim(p_reason), t.site_id, t.region_id);
  RETURN public.delay_period_json(r);
END $$;

-- reg_validate_catalog_base message: already Sham on a fresh install (0025/0169 write it so);
-- renamed here on a database that ran the older migrations. Either way the Sham message must be present.
DO $$
DECLARE def text; patched text;
BEGIN
  def := pg_get_functiondef('public.reg_validate_catalog_base(uuid)'::regprocedure);
  patched := replace(def,
    $a$'The issue needs an owner: an Aljeel person, a role or an external party (Q70).'$a$,
    $b$'The issue needs an owner: a Sham person, a role or an external party (Q70).'$b$);
  IF patched <> def THEN
    EXECUTE patched;
  ELSIF position($b$'The issue needs an owner: a Sham person, a role or an external party (Q70).'$b$ in def) = 0 THEN
    RAISE EXCEPTION '8857: the issue owner message was not found in reg_validate_catalog_base';
  END IF;
END $$;

-- Column and table comments.
COMMENT ON COLUMN users.ui_brand IS '0130/0164: the UI design the user chose (current, sham, executive, field, obsidian, sahara); null = follow the organization default (setting ui.identity). Written only by idm_update_own_profile.';
COMMENT ON TABLE staff_registry IS '0142 (B13): the Sham staff registry. Written only through people_save_staff (System Admin or an all-regions users.edit holder, reason, step-up, If-Match, audited); read only through people_staff_card (visibility applied) and the admin doors. Never hard-deleted.';

-- Self-check.
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM users WHERE ui_brand = 'aljeel';
  IF n > 0 THEN RAISE EXCEPTION '8857: % users rows still carry the old brand value', n; END IF;
  SELECT count(*) INTO n FROM settings WHERE key = 'ui.identity' AND value ->> 'default_brand' = 'aljeel';
  IF n > 0 THEN RAISE EXCEPTION '8857: the ui.identity setting still carries the old brand value'; END IF;
  SELECT count(*) INTO n FROM task_delay_periods WHERE party = 'aljeel';
  IF n > 0 THEN RAISE EXCEPTION '8857: % delay periods still carry the old party value', n; END IF;
  IF NOT ('sham' = ANY (public.ui_brands())) THEN RAISE EXCEPTION '8857: ui_brands() does not list sham'; END IF;
  IF position('aljeel' in pg_get_functiondef('public.delay_period_propose(uuid,date,date,text,uuid,text,text)'::regprocedure)) > 0 THEN
    RAISE EXCEPTION '8857: delay_period_propose still mentions the old party value';
  END IF;
  IF position('Aljeel' in pg_get_functiondef('public.reg_validate_catalog_base(uuid)'::regprocedure)) > 0 THEN
    RAISE EXCEPTION '8857: reg_validate_catalog_base still mentions the old name';
  END IF;
END $$;
