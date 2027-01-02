-- 4731_contract_payment_end_reminders: REN-R13 and REN-R14. Numbered above 4730 so it applies after 3032 and 3822 (the last whole replacements of expiry_radar_notify, patched in place below to call contract_and_end_reminders) and after 4730 (admin_set_expiry_radar, whose whole-value save the reminders door below merges the two keys back over).
--   R13: contract payment schedule. Three optional columns on external_party_contracts, written only by the approval of a Contractors contract record:
--        payment_every_months smallint (6 or 12) NULL, next_payment_date date NULL, payment_note text NULL. The reminder shows the next due date (the stored date advanced by whole
--        periods until it is today or later, for the notice only) and never writes the date, never creates an invoice, never changes a contract.
--   R14: reminders for the end dates of delegations (delegations.valid_to) and role assignments (user_role_assignments.valid_to). Notice only: nothing is extended, ended or changed.
--   Both are OFF by default: the entries `contract_payments` and `delegation_ends` of the setting expiry.radar (lead_days [14, 7]). Sibling function
--   contract_and_end_reminders(p_day) is called from expiry_radar_notify, patched in place below (final return only).
--   Recipients (approved visibility check, applied before a notice is written; no right is created):
--     R13: the creator of the source Contractors record if active, not deleted, not break-glass and in scope of the Contractors module; otherwise the Matrix holders of the
--          `contractors` register who are in scope; otherwise the System Admins.
--     R14: the person (the target user of a delegation, else the delegator for a role or group target; the holder of an ending role assignment) if active, not deleted, not
--          break-glass; plus their manager only when the manager already shares a region with the person (or covers all regions); if neither qualifies, the System Admins.
--     One in-app notice per recipient, source and lead step; the dedupe is a row of the existing sent-log contractor_alerts_sent (no new table).
-- Settings exposure: the two keys are read and edited on Settings > Alerts > Expiry radar (GET/PUT /settings/expiry-radar). The register doors
--   (expiry_radar_json / admin_set_expiry_radar) do not carry them and a save through them would drop the keys, so the API merges them back in the
--   same transaction through admin_set_expiry_radar_reminders() below (admin.settings edit, reason, audited when changed; absent keys are preserved).
-- No new table, no RLS or data-reset change (columns of an existing table) and no new permission. The reminder functions are definer-only; the daily job
-- reaches the entry function through expiry_radar_notify(), patched in place to call it.
-- Mirror: db/sql/4731_contract_payment_end_reminders.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

ALTER TABLE external_party_contracts ADD COLUMN IF NOT EXISTS payment_every_months smallint;
ALTER TABLE external_party_contracts ADD COLUMN IF NOT EXISTS next_payment_date date;
-- Item 15: an optional end date on a group membership. The date only drives the end reminder; it does not remove the member. Writes stay with pmis_definer (existing grants on the table are unchanged).
ALTER TABLE group_members ADD COLUMN IF NOT EXISTS ends_on date;
ALTER TABLE external_party_contracts ADD COLUMN IF NOT EXISTS payment_note text;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'external_party_contracts_payment_every_months_chk') THEN
    ALTER TABLE external_party_contracts ADD CONSTRAINT external_party_contracts_payment_every_months_chk CHECK (payment_every_months IS NULL OR payment_every_months IN (6, 12));
  END IF;
END $$;
COMMENT ON COLUMN external_party_contracts.payment_every_months IS '4731: optional payment period in months (6 or 12). Reminder only; no invoice is created.';

-- The payment period is a code of a list (Settings > Registers > Lists), like every other list field of a register.
INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('ContractPaymentPeriod', 'Contract payment period', 'دورة دفع العقد', false, 'confirmed', false, 'How often a contract payment falls due, in months. Reminder only; no invoice is created.')
ON CONFLICT (code) DO NOTHING;
INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('ContractPaymentPeriod', '6', 'Every 6 months', 'كل 6 أشهر', 10),
  ('ContractPaymentPeriod', '12', 'Every 12 months', 'كل 12 شهرًا', 20)
ON CONFLICT DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, list_catalogue, in_list, section, sort_order) VALUES
  ('contractors', 'payment_every_months', 'Payment every (months)',  'الدفع كل (أشهر)',      'list', false, false, false, NULL, 'ContractPaymentPeriod', false, 'Contract', 48),
  ('contractors', 'next_payment_date',    'Next payment date',       'تاريخ الدفعة القادمة', 'date', false, false, false, NULL, NULL, false, 'Contract', 49),
  ('contractors', 'payment_note',         'Payment note',            'ملاحظة الدفع',         'text', false, false, false, NULL, NULL, false, 'Contract', 51)
ON CONFLICT (register_key, code) DO NOTHING;

-- In-place, idempotent patches of the two contract functions of 0061 (never rebuilt from an old base).
DO $$
DECLARE
  def text;
  list_old text := '''contract_scopes'', ''contract_status''])';
  list_new text := '''contract_scopes'', ''contract_status'', ''payment_every_months'', ''next_payment_date'', ''payment_note''])';
  val_marker text := E'    SELECT x.id INTO other FROM public.register_records x WHERE x.register_key = ''contractors'' AND x.record_type = ''contract'' AND x.entity_id';
  val_add text := $blk$    IF nullif(btrim(coalesce(d ->> 'payment_every_months', '')), '') IS NOT NULL AND btrim(d ->> 'payment_every_months') NOT IN ('6', '12') THEN
      errs := errs || public.reg_err_item('/data/payment_every_months', 'not_in_list', '6 or 12 months.');
    END IF;
    IF char_length(coalesce(d ->> 'payment_note', '')) > 500 THEN
      errs := errs || public.reg_err_item('/data/payment_note', 'too_long', 'At most 500 characters.');
    END IF;
$blk$;
  cols_old text := E'status, origin, source_record_id)\n    VALUES (NEW.entity_id, NEW.external_party_id,';
  cols_new text := E'status, origin, source_record_id, payment_every_months, next_payment_date, payment_note)\n    VALUES (NEW.entity_id, NEW.external_party_id,';
  vals_old text := '''contract'', NEW.id)';
  vals_new text := '''contract'', NEW.id, nullif(btrim(d ->> ''payment_every_months''), '''')::smallint, coalesce(nullif(btrim(d ->> ''next_payment_date''), '''')::date, CASE WHEN nullif(btrim(d ->> ''payment_every_months''), '''') IS NOT NULL AND nullif(btrim(d ->> ''contract_start''), '''') IS NOT NULL THEN ((d ->> ''contract_start'')::date + make_interval(months => (d ->> ''payment_every_months'')::int))::date END), nullif(btrim(d ->> ''payment_note''), ''''))';
  upd_old text := 'end_date = EXCLUDED.end_date, status = EXCLUDED.status, source_record_id = EXCLUDED.source_record_id, updated_at = now();';
  upd_new text := 'end_date = EXCLUDED.end_date, status = EXCLUDED.status, source_record_id = EXCLUDED.source_record_id, payment_every_months = EXCLUDED.payment_every_months, next_payment_date = EXCLUDED.next_payment_date, payment_note = EXCLUDED.payment_note, updated_at = now();';
BEGIN
  def := pg_get_functiondef('public.reg_validate_contractors_p4b(uuid)'::regprocedure);
  IF position('payment_every_months' IN def) = 0 THEN
    IF position(list_old IN def) = 0 THEN RAISE EXCEPTION 'reg_validate_contractors_p4b() has no contract field list to patch'; END IF;
    IF position(val_marker IN def) = 0 THEN RAISE EXCEPTION 'reg_validate_contractors_p4b() has no duplicate check to patch'; END IF;
    EXECUTE replace(replace(def, list_old, list_new), val_marker, val_add || val_marker);
  END IF;

  def := pg_get_functiondef('public.p4b_contractors_on_approved()'::regprocedure);
  IF position('payment_every_months' IN def) = 0 THEN
    IF position(cols_old IN def) = 0 THEN RAISE EXCEPTION 'p4b_contractors_on_approved() has no contract column list to patch'; END IF;
    IF position(vals_old IN def) = 0 THEN RAISE EXCEPTION 'p4b_contractors_on_approved() has no contract values to patch'; END IF;
    IF position(upd_old IN def) = 0 THEN RAISE EXCEPTION 'p4b_contractors_on_approved() has no contract update to patch'; END IF;
    EXECUTE replace(replace(replace(def, cols_old, cols_new), vals_old, vals_new), upd_old, upd_new);
  END IF;
END $$;

-- The two entries of the setting, off by default; added only when absent.
UPDATE settings SET value = jsonb_set(value, '{contract_payments}', '{"enabled": false, "lead_days": [14, 7]}'::jsonb, true), updated_at = now()
 WHERE key = 'expiry.radar' AND jsonb_typeof(value) = 'object' AND NOT (value ? 'contract_payments');
UPDATE settings SET value = jsonb_set(value, '{delegation_ends}', '{"enabled": false, "lead_days": [14, 7], "roles": true, "delegations": true}'::jsonb, true), updated_at = now()
 WHERE key = 'expiry.radar' AND jsonb_typeof(value) = 'object' AND NOT (value ? 'delegation_ends');

-- Definer-only helpers.
CREATE OR REPLACE FUNCTION ren_user_ok(p_user uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- door rule (4731): a signed-in person, the signed job (via = job with a job_name) or a migration; a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) AND NOT public.app_is_seeding() THEN
    RAISE EXCEPTION 'ren_user_ok: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_user AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass);
END $$;

-- Does the manager already have access to the person: shares a region with an active assignment of the person, or covers all regions.
CREATE OR REPLACE FUNCTION ren_manager_covers(p_manager uuid, p_person uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  -- door rule (4731): a signed-in person, the signed job (via = job with a job_name) or a migration; a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) AND NOT public.app_is_seeding() THEN
    RAISE EXCEPTION 'ren_manager_covers: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN public.ren_user_ok(p_manager) AND EXISTS (
    SELECT 1 FROM public.user_role_assignments m
     WHERE m.user_id = p_manager AND m.valid_from <= now() AND (m.valid_to IS NULL OR m.valid_to > now())
       AND (m.all_regions OR EXISTS (
         SELECT 1 FROM public.user_role_assignments pa
          WHERE pa.user_id = p_person AND pa.valid_from <= now() AND (pa.valid_to IS NULL OR pa.valid_to > now())
            AND (pa.all_regions = false) AND EXISTS (SELECT 1 FROM public.user_role_assignment_regions pr JOIN public.user_role_assignment_regions mr ON mr.region_id = pr.region_id AND mr.assignment_id = m.id WHERE pr.assignment_id = pa.id))));
END $$;

-- The daily entry: R13 and R14. Returns the number of notices written.
CREATE OR REPLACE FUNCTION contract_and_end_reminders(p_day date DEFAULT NULL) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  d date := coalesce(p_day, public.cal_today());
  cfg jsonb; c jsonb; leads integer[]; lead integer; tier integer; days_left integer; due date; n integer := 0; rows_n integer;
  rec record; u uuid; targets uuid[]; v_title text; v_body text; mgr uuid; module text := public.reg_module('contractors');
  lvl text; cell uuid; holder record; mark text;
BEGIN
  SELECT value INTO cfg FROM public.settings WHERE key = 'expiry.radar';
  IF cfg IS NULL OR jsonb_typeof(cfg) <> 'object' OR coalesce((cfg ->> 'enabled')::boolean, true) IS NOT TRUE THEN RETURN 0; END IF;
  -- Both sources off (the default): nothing to write, so return before the door rule and a bare expiry_radar_notify()
  -- call (no signed context, as in its own tests) still returns its count. The door rule guards the writing path.
  IF NOT ((jsonb_typeof(cfg -> 'contract_payments') = 'object' AND cfg -> 'contract_payments' ->> 'enabled' = 'true')
       OR (jsonb_typeof(cfg -> 'delegation_ends') = 'object' AND cfg -> 'delegation_ends' ->> 'enabled' = 'true')) THEN RETURN 0; END IF;
  -- door rule (4731): a signed-in person, the signed job (via = job with a job_name) or a migration; a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) AND NOT public.app_is_seeding() THEN
    RAISE EXCEPTION 'contract_and_end_reminders: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;

  -- R13: contract payments
  c := cfg -> 'contract_payments';
  IF jsonb_typeof(c) = 'object' AND coalesce((c ->> 'enabled')::boolean, false) IS TRUE AND jsonb_typeof(c -> 'lead_days') = 'array' THEN
    SELECT coalesce(array_agg(x::integer ORDER BY x::integer), ARRAY[]::integer[]) INTO leads FROM jsonb_array_elements_text(c -> 'lead_days') x WHERE x ~ '^[0-9]{1,3}$';
    IF coalesce(array_length(leads, 1), 0) > 0 THEN
      FOR rec IN
        SELECT k.id, k.contract_ref, k.payment_every_months AS m, k.next_payment_date AS nd, k.payment_note, k.source_record_id,
               (SELECT r.created_by FROM public.register_records r WHERE r.id = k.source_record_id) AS creator, p.name AS party
          FROM public.external_party_contracts k JOIN public.external_parties p ON p.id = k.party_id
         WHERE k.status = 'active' AND k.payment_every_months IN (6, 12) AND k.next_payment_date IS NOT NULL AND (k.end_date IS NULL OR k.end_date >= d)
      LOOP
        due := rec.nd;
        WHILE due < d LOOP due := (due + make_interval(months => rec.m))::date; END LOOP;
        days_left := due - d;
        IF days_left > leads[array_length(leads, 1)] THEN CONTINUE; END IF;
        tier := NULL;
        FOREACH lead IN ARRAY leads LOOP IF lead >= days_left THEN tier := lead; EXIT; END IF; END LOOP;
        IF tier IS NULL THEN CONTINUE; END IF;
        mark := to_char(due, 'YYYY-MM-DD') || ':' || tier::text;
        INSERT INTO public.contractor_alerts_sent (kind, ref_id, detail) VALUES ('contract_payment', rec.id, mark) ON CONFLICT DO NOTHING;
        GET DIAGNOSTICS rows_n = ROW_COUNT;
        IF rows_n = 0 THEN CONTINUE; END IF;
        targets := ARRAY[]::uuid[];
        IF rec.creator IS NOT NULL AND public.reg_user_in_scope(rec.creator, NULL, module) THEN targets := ARRAY[rec.creator]; END IF;
        IF coalesce(array_length(targets, 1), 0) = 0 THEN
          FOREACH lvl IN ARRAY ARRAY['entry', 'review', 'approve'] LOOP
            cell := public.reg_cell_row('contractors', NULL, lvl);
            IF cell IS NULL THEN CONTINUE; END IF;
            FOR holder IN SELECT DISTINCT e.user_id FROM public.reg_eligible_cell(cell, NULL, module, 'entry') e LOOP
              IF public.reg_user_in_scope(holder.user_id, NULL, module) AND NOT (holder.user_id = ANY (targets)) THEN targets := targets || holder.user_id; END IF;
            END LOOP;
          END LOOP;
        END IF;
        IF coalesce(array_length(targets, 1), 0) = 0 THEN
          targets := coalesce((SELECT array_agg(DISTINCT gm.user_id) FROM public.group_members gm JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
                                 WHERE public.ren_user_ok(gm.user_id)), ARRAY[]::uuid[]);
        END IF;
        v_title := 'Payment due in ' || tier::text || ' days or less: contract ' || coalesce(rec.contract_ref, rec.party) || ' (' || to_char(due, 'YYYY-MM-DD') || ')';
        v_body := days_left::text || ' day(s) left to the payment date ' || to_char(due, 'YYYY-MM-DD') || ' of the contract of ' || rec.party || '.'
                  || CASE WHEN rec.payment_note IS NOT NULL THEN ' Note: ' || left(rec.payment_note, 200) ELSE '' END || ' This is a reminder only.';
        FOREACH u IN ARRAY targets LOOP
          INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
          VALUES (u, 'in_app', 'expiry_radar', v_title, v_body, CASE WHEN rec.source_record_id IS NULL THEN '/registers/contractors' ELSE '/registers/contractors/records/' || rec.source_record_id::text END);
          n := n + 1;
        END LOOP;
      END LOOP;
    END IF;
  END IF;

  -- R14: delegation and role assignment end dates
  c := cfg -> 'delegation_ends';
  IF jsonb_typeof(c) = 'object' AND coalesce((c ->> 'enabled')::boolean, false) IS TRUE AND jsonb_typeof(c -> 'lead_days') = 'array' THEN
    SELECT coalesce(array_agg(x::integer ORDER BY x::integer), ARRAY[]::integer[]) INTO leads FROM jsonb_array_elements_text(c -> 'lead_days') x WHERE x ~ '^[0-9]{1,3}$';
    IF coalesce(array_length(leads, 1), 0) > 0 THEN
      FOR rec IN
        SELECT 'delegation'::text AS src, dg.id AS ref, coalesce(dg.target_user_id, dg.from_user_id) AS person, (dg.valid_to AT TIME ZONE 'Africa/Tripoli')::date AS dt, 'A delegation'::text AS what,
               'Acting for: ' || coalesce((SELECT uf.display_name FROM public.users uf WHERE uf.id = dg.from_user_id), '?') || '.' AS extra
          FROM public.delegations dg
         WHERE coalesce((c ->> 'delegations')::boolean, true) IS TRUE AND NOT dg.revoked AND dg.valid_to IS NOT NULL AND dg.valid_to > now()
        UNION ALL
        SELECT 'role'::text, a.id, a.user_id, (a.valid_to AT TIME ZONE 'Africa/Tripoli')::date, 'A role assignment'::text, NULL::text
          FROM public.user_role_assignments a
         WHERE coalesce((c ->> 'roles')::boolean, true) IS TRUE AND a.valid_to IS NOT NULL AND a.valid_to > now()
        UNION ALL
        SELECT 'group'::text, md5(gm2.group_id::text || gm2.user_id::text)::uuid, gm2.user_id, gm2.ends_on, 'A group membership'::text, NULL::text
          FROM public.group_members gm2 JOIN public.groups g2 ON g2.id = gm2.group_id AND g2.is_active
         WHERE coalesce((c ->> 'groups')::boolean, true) IS TRUE AND gm2.ends_on IS NOT NULL AND gm2.ends_on >= d
      LOOP
        days_left := rec.dt - d;
        IF days_left < 0 OR days_left > leads[array_length(leads, 1)] THEN CONTINUE; END IF;
        tier := NULL;
        FOREACH lead IN ARRAY leads LOOP IF lead >= days_left THEN tier := lead; EXIT; END IF; END LOOP;
        IF tier IS NULL THEN CONTINUE; END IF;
        mark := to_char(rec.dt, 'YYYY-MM-DD') || ':' || tier::text;
        INSERT INTO public.contractor_alerts_sent (kind, ref_id, detail) VALUES ('end_' || rec.src, rec.ref, mark) ON CONFLICT DO NOTHING;
        GET DIAGNOSTICS rows_n = ROW_COUNT;
        IF rows_n = 0 THEN CONTINUE; END IF;
        targets := ARRAY[]::uuid[];
        IF public.ren_user_ok(rec.person) THEN targets := ARRAY[rec.person]; END IF;
        SELECT x.manager_id INTO mgr FROM public.users x WHERE x.id = rec.person;
        IF mgr IS NOT NULL AND public.ren_manager_covers(mgr, rec.person) AND NOT (mgr = ANY (targets)) THEN targets := targets || mgr; END IF;
        IF coalesce(array_length(targets, 1), 0) = 0 THEN
          targets := coalesce((SELECT array_agg(DISTINCT gm.user_id) FROM public.group_members gm JOIN public.groups g ON g.id = gm.group_id AND g.is_system_admins AND g.is_active
                                 WHERE public.ren_user_ok(gm.user_id)), ARRAY[]::uuid[]);
        END IF;
        v_title := rec.what || ' ends in ' || tier::text || ' days or less (' || to_char(rec.dt, 'YYYY-MM-DD') || ')';
        v_body := days_left::text || ' day(s) left. ' || rec.what || ' ends on ' || to_char(rec.dt, 'YYYY-MM-DD') || '. This is a reminder only: nothing is extended or removed.' || coalesce(' ' || rec.extra, '');
        FOREACH u IN ARRAY targets LOOP
          INSERT INTO public.notifications (user_id, channel, kind, title, body, link)
          VALUES (u, 'in_app', 'expiry_radar', v_title, v_body, CASE WHEN rec.src IN ('role', 'group') THEN '/admin/users/' || rec.person::text ELSE '/absence' END);
          n := n + 1;
        END LOOP;
      END LOOP;
    END IF;
  END IF;
  RETURN n;
END $$;

-- Item 15 writer: the date of a membership. Same checks as idm_group_remove_member. EXECUTE for the app role is granted below, same shape as idm_group_remove_member.
CREATE OR REPLACE FUNCTION idm_group_set_member_end(p_group uuid, p_user uuid, p_ends date, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.idm_actor('groups', 'edit');
  PERFORM public.idm_need_reason(p_reason);
  PERFORM public.idm_need_global('groups', 'edit');
  IF NOT EXISTS (SELECT 1 FROM public.groups WHERE id = p_group) THEN RAISE EXCEPTION 'group not found'; END IF;
  IF EXISTS (SELECT 1 FROM public.groups WHERE id = p_group AND is_system_admins) AND NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'a delegate cannot change an admin' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.idm_assert_group_within_actor(p_group);
  IF p_ends IS NOT NULL AND p_ends < public.cal_today() THEN RAISE EXCEPTION 'the end date is in the past' USING ERRCODE = 'check_violation'; END IF;
  UPDATE public.group_members SET ends_on = p_ends WHERE group_id = p_group AND user_id = p_user;
  IF NOT FOUND THEN RAISE EXCEPTION 'not a member' USING ERRCODE = 'no_data_found'; END IF;
  PERFORM public.idm_audit('group_member_end_set', 'group', p_group::text, jsonb_build_object('user', p_user, 'ends_on', p_ends), NULL, p_reason);
END $$;

DO $$
DECLARE f text; def text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ren_user_ok(uuid)', 'ren_manager_covers(uuid,uuid)', 'contract_and_end_reminders(date)', 'idm_group_set_member_end(uuid,uuid,date,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  -- BEGIN GRANT (one of the two grants of this migration; needs the owner's yes before merge)
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION idm_group_set_member_end(uuid, uuid, date, text) TO pmis_app;
  END IF;
  -- END GRANT
  -- No grant to pmis_app: the daily job calls expiry_radar_notify(), which already has it and now calls contract_and_end_reminders() itself.
  def := pg_get_functiondef('public.expiry_radar_notify(date)'::regprocedure);
  IF position('contract_and_end_reminders' IN def) = 0 THEN
    IF length(def) - length(replace(def, E'  RETURN n;\nEND', '')) <> length(E'  RETURN n;\nEND') THEN RAISE EXCEPTION 'expiry_radar_notify() final return not found exactly once'; END IF;
    EXECUTE replace(def, E'  RETURN n;\nEND', E'  RETURN n + public.contract_and_end_reminders(p_day);\nEND');
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('contract_end_reminders_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'expiry.radar', 'entries', jsonb_build_array('contract_payments', 'delegation_ends'), 'enabled', false),
        'Contract payment schedule and delegation/role end reminders, notices only, off by default (migration 4731, REN-R13 and REN-R14).');

-- Settings door for the two reminder keys (see the header): merges contract_payments and delegation_ends back into expiry.radar after
-- admin_set_expiry_radar() has saved the registers (that door replaces the whole value and would drop the keys). Same rights and reason as
-- the register door; the version was already checked and bumped there, in the same transaction. Audited only when a key actually changes.
CREATE OR REPLACE FUNCTION admin_set_expiry_radar_reminders(p_contract jsonb, p_delegation jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before jsonb;
BEGIN
  -- door rule (4731): a signed-in person, the signed job (via = job with a job_name) or a migration; a bare session is refused.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) AND NOT public.app_is_seeding() THEN
    RAISE EXCEPTION 'admin_set_expiry_radar_reminders: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(p_contract) IS DISTINCT FROM 'object' OR jsonb_typeof(p_contract -> 'enabled') IS DISTINCT FROM 'boolean'
     OR jsonb_typeof(p_contract -> 'lead_days') IS DISTINCT FROM 'array' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/contract_payments', 'invalid', 'An object with enabled and lead_days.')));
  END IF;
  IF jsonb_typeof(p_delegation) IS DISTINCT FROM 'object' OR jsonb_typeof(p_delegation -> 'enabled') IS DISTINCT FROM 'boolean'
     OR jsonb_typeof(p_delegation -> 'lead_days') IS DISTINCT FROM 'array' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/delegation_ends', 'invalid', 'An object with enabled and lead_days.')));
  END IF;
  SELECT value INTO before FROM public.settings WHERE key = 'expiry.radar' FOR UPDATE;
  IF before IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'The expiry.radar setting does not exist yet.')));
  END IF;
  UPDATE public.settings
     SET value = value || jsonb_build_object('contract_payments', p_contract, 'delegation_ends', p_delegation),
         updated_by = public.app_actor(), updated_at = clock_timestamp()
   WHERE key = 'expiry.radar';
  IF (before -> 'contract_payments') IS DISTINCT FROM p_contract OR (before -> 'delegation_ends') IS DISTINCT FROM p_delegation THEN
    PERFORM public.log_audit_write('expiry_radar_reminders_update', 'setting', 'expiry.radar',
      jsonb_build_object('contract_payments', before -> 'contract_payments', 'delegation_ends', before -> 'delegation_ends'),
      jsonb_build_object('contract_payments', p_contract, 'delegation_ends', p_delegation), btrim(p_reason));
  END IF;
  RETURN jsonb_build_object('contract_payments', p_contract, 'delegation_ends', p_delegation);
END $$;

DO $$
BEGIN
  EXECUTE 'ALTER FUNCTION admin_set_expiry_radar_reminders(jsonb,jsonb,text) OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION admin_set_expiry_radar_reminders(jsonb,jsonb,text) FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION admin_set_expiry_radar_reminders(jsonb,jsonb,text) TO pmis_definer';
  -- BEGIN GRANT (the second grant of this migration; needs the owner's yes before merge)
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION admin_set_expiry_radar_reminders(jsonb, jsonb, text) TO pmis_app;
  END IF;
  -- END GRANT
END $$;
