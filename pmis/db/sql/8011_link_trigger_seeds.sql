-- 8011_link_trigger_seeds: F5 + F1 + F2 (deep review 2026-12-05, area 4). Notifications and proposals only; no record is ever written in place, no new table, no grant or permission change.
-- Mirror: db/sql/8011_link_trigger_seeds.sql (kept identical to prisma/migrations/8011_link_trigger_seeds/migration.sql).
--
-- F5 (critical): alert_rules_run() (0342) and alert_rules_kpi_run() (0348) iterate the enabled alert_rules rows, and the table ships empty: the only
--   INSERTs in the repo sit inside the admin-only save functions (0342:136, 0348:138), so every kind of the closed catalogue -- including the three
--   link-health kinds link_orphans (0650), link_empty (1083) and link_conflict (1477) -- can never fire as shipped. (The review says 18 kinds; the
--   closed catalogue as built is 16: the kind union in schema.d.ts, the kinds list of alert-rules.service.ts and the alert_rules_run() branches agree
--   on 16. One seed rule per kind, 16 rows.)
--   Shape follows the admin save (admin_alert_rule_save): code per the code check, kind of the closed catalogue, params exactly as
--   alert_rule_params_errs() accepts, audience {"type":"system_admin"}, EN+AR titles/bodies with the kind's documented placeholders, link NULL where
--   the run branch already supplies its default, enabled FALSE, locked false. AUTO-G14 (switch-on review 2026-12-05): the 16 seeds ship OFF -- a seed
--   rule fires only after an admin reviews its params and enables it in Settings (an admin can edit or enable any seed rule; a locked rule could
--   not be). created_by/updated_by is the System actor of 1368 (fixed id, purged tombstone, cannot sign in): a migration has no signed-in
--   actor, and the same row is re-inserted here idempotently so this migration does not depend on 1368 having run first.
--   The broad rules use empty params where the kind allows it (link_orphans/link_empty/link_conflict with {} check every declared link; sla_breach,
--   region_progress_drop, stuck_site, contractor_rejection_spike, dlp_ending, advance_unsettled with {} use their documented defaults), and the
--   narrowest safe example where the kind needs one (record_idle: issues/entry/7, as the Automation-centre template; date_approaching:
--   invoices/due_date/14; result_failed: quality/result Fail+Rejected, both real values of the QIResult list; kpi_threshold: sla_breach above 10,
--   a catalogue KPI of 0108, op above, value in its unit).
-- F2: link_trigger_field_type() (0629) admits only date/list/list_code, while the write-time triggers copy text (pr_no, po_wo_no, order_contractor).
--   The allowed types become date/list/list_code/text/number, in link_trigger_field_type(), in the field lists of link_triggers_json(), and in the
--   save errors of link_trigger_save(). The same-type rule and the never-derived rule stay, and everything stays propose-only through the admin +
--   reason + audit doors. Patched in place on the stored text (repo rule 3), idempotent, anchor-checked.
-- F1: nothing fires when a link is created or changed -- no trigger on register_records compares the link field, only the daily propose-only
--   link_triggers_run() sees it. Folded into the host trigger function outbound_on_register_record() (no new trigger; the budget stays 49): when an approved current record is inserted, or its
--   link field, state or current flag changes, link_triggers_run_record() evaluates the enabled link triggers of that register for that record only,
--   reusing link_trigger_pending() (the same approved/current/no-open-version/no-existing-proposal checks as the daily run). The daily run stays as
--   the catch-up (e.g. when the linked record is approved after the source). Proposals, notifications and the audit row are the same shape as the
--   daily run's; nothing is written in place. (audit_log.via stays 'job': the column is a closed list with no 'trigger' value.)
--   Out of scope here, by design: seeding link_triggers rows themselves (verdict V-K1, carrier #2075) and re-firing when the linked-to record's
--   value changes (verdict F4) -- this trigger watches the record that holds the link.

SELECT set_config('app.region_ids', '*', true);

-- 0. the System actor (1368): fixed id, purged tombstone, no sign-in. Re-inserted idempotently so the seed below never depends on 1368.
INSERT INTO public.users (id, email, display_name, status, deleted_at, delete_reason, purged_at, purge_reason, purged_identifiers, updated_at)
VALUES ('00000000-0000-4000-a000-000000000001', 'purged-00000000-0000-4000-a000-000000000001@purged.invalid', 'System', 'disabled', now(),
        'Internal System actor of automatic actions: not a person and no sign-in.', now(), 'Internal System actor: no sign-in, no identifiers.',
        '{"system": true}'::jsonb, now())
ON CONFLICT (id) DO NOTHING;

-- 1. F5: one DISABLED, unlocked seed rule per kind of the closed catalogue (16 kinds) -- shipped off per AUTO-G14, enabled in Settings.
INSERT INTO public.alert_rules (code, kind, params, audience, title_en, title_ar, body_en, body_ar, link, enabled, locked, created_by, updated_by)
VALUES
  ('seed-weekly-status-missing', 'weekly_status_missing', '{}'::jsonb, '{"type":"system_admin"}'::jsonb,
   'Weekly status missing: {{region}}', 'التحديث الأسبوعي غير مسلّم: {{region}}',
   'No weekly status update for {{region}} for the week of {{week}}.', 'لا يوجد تحديث أسبوعي للمنطقة {{region}} لأسبوع {{week}}.',
   '/status-updates', false, false, '00000000-0000-4000-a000-000000000001'::uuid, '00000000-0000-4000-a000-000000000001'::uuid),
  ('seed-record-idle-issues', 'record_idle', '{"register_key":"issues","state":"entry","days":7}'::jsonb, '{"type":"system_admin"}'::jsonb,
   'Issue idle for {{days}} days: {{record}}', 'مشكلة بلا حركة منذ {{days}} أيام: {{record}}',
   '{{record}} has been {{state}} for at least {{days}} days.', '{{record}} في حالة {{state}} منذ {{days}} أيام على الأقل.',
   NULL, false, false, '00000000-0000-4000-a000-000000000001'::uuid, '00000000-0000-4000-a000-000000000001'::uuid),
  ('seed-kpi-sla-breach', 'kpi_threshold', '{"kpi":"sla_breach","op":"above","value":10}'::jsonb, '{"type":"system_admin"}'::jsonb,
   'KPI over threshold: {{kpi}}', 'مؤشر فوق الحد: {{kpi}}',
   '{{kpi}} is {{value}} against a threshold of {{threshold}}.', '{{kpi}} بلغ {{value}} مقابل حد {{threshold}}.',
   NULL, false, false, '00000000-0000-4000-a000-000000000001'::uuid, '00000000-0000-4000-a000-000000000001'::uuid),
  ('seed-advance-unsettled', 'advance_unsettled', '{}'::jsonb, '{"type":"system_admin"}'::jsonb,
   'Advance not settled: {{record}}', 'سلفة غير مسوّاة: {{record}}',
   '{{record}} is {{state}} and has been open for {{days}} days.', '{{record}} في حالة {{state}} ومفتوحة منذ {{days}} أيام.',
   NULL, false, false, '00000000-0000-4000-a000-000000000001'::uuid, '00000000-0000-4000-a000-000000000001'::uuid),
  ('seed-invoice-due-soon', 'invoice_due_soon', '{"days":7}'::jsonb, '{"type":"system_admin"}'::jsonb,
   'Invoice due soon: {{record}}', 'فاتورة تستحق قريباً: {{record}}',
   'Invoice {{record}} is due on {{due}} ({{days}} days left).', 'الفاتورة {{record}} تستحق في {{due}} (متبقي {{days}} أيام).',
   NULL, false, false, '00000000-0000-4000-a000-000000000001'::uuid, '00000000-0000-4000-a000-000000000001'::uuid),
  ('seed-stock-below-reorder', 'stock_below_reorder', '{}'::jsonb, '{"type":"system_admin"}'::jsonb,
   'Stock below reorder level: {{item}}', 'المخزون دون حد إعادة الطلب: {{item}}',
   '{{item}} has {{available}} available against a reorder level of {{level}}.', '{{item}} المتاح منه {{available}} مقابل حد إعادة طلب {{level}}.',
   NULL, false, false, '00000000-0000-4000-a000-000000000001'::uuid, '00000000-0000-4000-a000-000000000001'::uuid),
  ('seed-link-orphans', 'link_orphans', '{"min_rows":1}'::jsonb, '{"type":"system_admin"}'::jsonb,
   'Broken register links: {{register}}', 'روابط سجلات مكسورة: {{register}}',
   '{{count}} row(s) of {{register}} point to a record that no longer exists ({{field}}).', '{{count}} صف في {{register}} يشير إلى سجل غير موجود ({{field}}).',
   '/admin/settings/alerts/rules', false, false, '00000000-0000-4000-a000-000000000001'::uuid, '00000000-0000-4000-a000-000000000001'::uuid),
  ('seed-sla-breach', 'sla_breach', '{}'::jsonb, '{"type":"system_admin"}'::jsonb,
   'SLA breach: {{party}}', 'تجاوز SLA: {{party}}',
   '{{party}} ({{type}}) has {{snags}} late snag(s), {{days}} day(s) late in all.', '{{party}} ({{type}}) لديه {{snags}} ملاحظة متأخرة بإجمالي {{days}} يوم تأخير.',
   NULL, false, false, '00000000-0000-4000-a000-000000000001'::uuid, '00000000-0000-4000-a000-000000000001'::uuid),
  ('seed-date-approaching', 'date_approaching', '{"register_key":"invoices","date_field":"due_date","days_before":14}'::jsonb, '{"type":"system_admin"}'::jsonb,
   'Date approaching: {{record}}', 'تاريخ يقترب: {{record}}',
   '{{record}} ({{register}}): {{field}} is {{due}} ({{days}} days left).', '{{record}} ({{register}}): {{field}} في {{due}} (متبقي {{days}} أيام).',
   NULL, false, false, '00000000-0000-4000-a000-000000000001'::uuid, '00000000-0000-4000-a000-000000000001'::uuid),
  ('seed-region-progress-drop', 'region_progress_drop', '{}'::jsonb, '{"type":"system_admin"}'::jsonb,
   'Progress drop: {{region}}', 'تراجع التقدم: {{region}}',
   '{{region}} fell {{drop}} points ({{from}} to {{to}}) over {{days}} days.', 'تراجع {{region}} بمقدار {{drop}} نقطة (من {{from}} إلى {{to}}) خلال {{days}} أيام.',
   NULL, false, false, '00000000-0000-4000-a000-000000000001'::uuid, '00000000-0000-4000-a000-000000000001'::uuid),
  ('seed-stuck-site', 'stuck_site', '{}'::jsonb, '{"type":"system_admin"}'::jsonb,
   'Stuck site: {{site}}', 'موقع متوقف: {{site}}',
   '{{site}} ({{region}}) has had no change for {{days}} days.', '{{site}} ({{region}}) بلا تغيير منذ {{days}} أيام.',
   NULL, false, false, '00000000-0000-4000-a000-000000000001'::uuid, '00000000-0000-4000-a000-000000000001'::uuid),
  ('seed-contractor-rejection-spike', 'contractor_rejection_spike', '{}'::jsonb, '{"type":"system_admin"}'::jsonb,
   'Rejection spike: {{contractor}}', 'قفزة في الرفض: {{contractor}}',
   '{{contractor}} had {{count}} returns in {{days}} days ({{previous}} before).', '{{contractor}} سجل {{count}} إعادة خلال {{days}} أيام ({{previous}} قبلها).',
   NULL, false, false, '00000000-0000-4000-a000-000000000001'::uuid, '00000000-0000-4000-a000-000000000001'::uuid),
  ('seed-link-empty', 'link_empty', '{"min_rows":1}'::jsonb, '{"type":"system_admin"}'::jsonb,
   'Records without a link: {{register}}', 'سجلات بلا رابط: {{register}}',
   '{{count}} row(s) of {{register}} have an empty {{field}} (target {{target}}).', '{{count}} صف في {{register}} حقل الرابط {{field}} فيها فارغ (الهدف {{target}}).',
   '/admin/settings/alerts/rules', false, false, '00000000-0000-4000-a000-000000000001'::uuid, '00000000-0000-4000-a000-000000000001'::uuid),
  ('seed-dlp-ending', 'dlp_ending', '{"days_before":30}'::jsonb, '{"type":"system_admin"}'::jsonb,
   'DLP ending: {{site}}', 'انتهاء DLP: {{site}}',
   '{{site}} ({{region}}): {{task}} DLP ends {{date}} ({{days}} days left).', '{{site}} ({{region}}): DLP للمهمة {{task}} ينتهي {{date}} (متبقي {{days}} أيام).',
   NULL, false, false, '00000000-0000-4000-a000-000000000001'::uuid, '00000000-0000-4000-a000-000000000001'::uuid),
  ('seed-result-failed', 'result_failed', '{"register_key":"quality","field_code":"result","fail_values":["Fail","Rejected"]}'::jsonb, '{"type":"system_admin"}'::jsonb,
   'Failed result: {{record}}', 'نتيجة فاشلة: {{record}}',
   '{{record}} ({{register}}) has result {{result}}.', '{{record}} ({{register}}) نتيجته {{result}}.',
   NULL, false, false, '00000000-0000-4000-a000-000000000001'::uuid, '00000000-0000-4000-a000-000000000001'::uuid),
  ('seed-link-conflict', 'link_conflict', '{"min_rows":1}'::jsonb, '{"type":"system_admin"}'::jsonb,
   'Closed records with open links: {{register}}', 'سجلات مغلقة مرتبطة بسجلات مفتوحة: {{register}}',
   '{{count}} approved row(s) of {{register}} point to a record that is still open ({{field}}).', '{{count}} صف معتمد في {{register}} يشير إلى سجل لا يزال مفتوحاً ({{field}}).',
   '/admin/settings/alerts/rules', false, false, '00000000-0000-4000-a000-000000000001'::uuid, '00000000-0000-4000-a000-000000000001'::uuid)
ON CONFLICT (code) DO NOTHING;

-- The seeds must pass the same params check the admin save applies; fail loudly here, not in the daily job.
DO $$
DECLARE r record; errs jsonb;
BEGIN
  FOR r IN SELECT * FROM public.alert_rules WHERE code LIKE 'seed-%' LOOP
    errs := public.alert_rule_params_errs(r.kind, r.params);
    IF errs <> '[]'::jsonb THEN RAISE EXCEPTION '5068: seed rule % (%) fails alert_rule_params_errs: %', r.code, r.kind, errs; END IF;
  END LOOP;
END $$;

-- 2. F2: text and number join the link-trigger field types (stored-text patches, repo rule 3: idempotent, anchor-checked).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.link_trigger_field_type(text,text)'::regprocedure);
  IF position('''list_code'', ''text''' IN def) = 0 THEN
    IF position('IN (''date'', ''list'', ''list_code'')' IN def) = 0 THEN RAISE EXCEPTION 'link_trigger_field_type: the field-type list anchor was not found'; END IF;
    EXECUTE replace(def, 'IN (''date'', ''list'', ''list_code'')', 'IN (''date'', ''list'', ''list_code'', ''text'', ''number'')');
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.link_triggers_json()'::regprocedure);
  IF position('''list_code'', ''text''' IN def) = 0 THEN
    IF position('IN (''date'', ''list'', ''list_code'')' IN def) = 0 THEN RAISE EXCEPTION 'link_triggers_json: the field-type list anchor was not found'; END IF;
    EXECUTE replace(def, 'IN (''date'', ''list'', ''list_code'')', 'IN (''date'', ''list'', ''list_code'', ''text'', ''number'')');
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.link_trigger_save(uuid,text,text,text,text,boolean,text)'::regprocedure);
  IF position('date, list, text or number field' IN def) = 0 THEN
    IF position('A date or list field of the ' IN def) = 0 THEN RAISE EXCEPTION 'link_trigger_save: the field-type error anchor was not found'; END IF;
    EXECUTE replace(def, 'A date or list field of the ', 'A date, list, text or number field of the ');
  END IF;
END $$;

-- 3. F1: evaluate the enabled link triggers of one record at change time (propose-only; the daily run stays as catch-up).
-- The proposal, notification and audit rows are the same shape as link_triggers_run() writes; only the scope differs (one record, not every trigger).
CREATE OR REPLACE FUNCTION link_triggers_run_record(p_record uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  src public.register_records;
  t record; r record; n integer; total integer := 0; h record;
BEGIN
  -- grant-gate: internal function, called only by the register_records trigger (definer chain); no role of the API can execute it. Propose-only: it writes proposals and notifications, never the record.
  -- grant-gate: the change trigger only. A direct call from an application session proposes work on any record, so it needs trigger depth or a superuser session.
  IF pg_trigger_depth() = 0 AND coalesce(current_setting('is_superuser', true), 'off') <> 'on' THEN
    RAISE EXCEPTION 'link_triggers_run_record: trigger context required' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO src FROM public.register_records x WHERE x.id = p_record;
  IF NOT FOUND OR NOT src.is_current OR src.state <> 'approved' THEN RETURN 0; END IF;
  FOR t IN SELECT x.id, x.register_key, x.field_code, x.target_field, k.target_register FROM public.link_triggers x
           JOIN public.register_links k ON k.register_key = x.register_key AND k.field_code = x.field_code AND k.is_active WHERE x.enabled AND x.register_key = src.register_key ORDER BY x.register_key, x.field_code, x.target_field LOOP
    n := 0;
    FOR r IN SELECT * FROM public.link_trigger_pending(t.id) WHERE source_record = p_record LOOP
      INSERT INTO public.link_trigger_proposals (trigger_id, source_record, target_entity, target_record, target_register, target_field, before_value, after_value)
      VALUES (t.id, r.source_record, r.target_entity, r.target_record, r.target_register, t.target_field, r.before_value, r.after_value)
      ON CONFLICT (trigger_id, source_record) DO NOTHING;
      IF FOUND THEN
        n := n + 1;
        FOR h IN SELECT DISTINCT e.user_id FROM public.reg_entry_holders(r.target_register, r.target_region) e LOOP
          IF NOT EXISTS (SELECT 1 FROM public.notifications x WHERE x.user_id = h.user_id AND x.kind = 'alert_rule' AND x.link = '/link-proposals' AND x.read_at IS NULL
                           AND x.title = 'Proposed update from a linked record') THEN
            INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
            VALUES (h.user_id, 'in_app', 'alert_rule', 'Proposed update from a linked record',
                    'A linked record changed. Review the proposed new version of ' || coalesce(r.target_code, r.target_register) || ' (' || t.target_field || ').', '/link-proposals',
                    (SELECT d.module_key FROM public.register_definitions d WHERE d.register_key = r.target_register));
          END IF;
        END LOOP;
      END IF;
    END LOOP;
    IF n > 0 THEN
      INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason, via, job_name)
      VALUES ('link_trigger_run', 'link_trigger', t.id::text, jsonb_build_object('register', t.register_key, 'field', t.field_code, 'target_field', t.target_field, 'proposals', n),
              'Automatic run of a link trigger: proposals only, no record changed', 'job', 'link_triggers');
      total := total + n;
    END IF;
  END LOOP;
  RETURN total;
END $$;

-- The change-time gate: only an approved current record, only when it is inserted or its link field, state or current flag changes. Anything else
-- returns before any trigger is looked at, so ordinary edits cost one cheap loop over the enabled triggers of the register (zero rows today).
-- The pending check itself re-verifies approved/current, the target match and the no-open-version/no-existing-proposal rules.
CREATE OR REPLACE FUNCTION link_trigger_on_record_change(p_op text, p_old public.register_records, p_new public.register_records) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  t record; changed boolean := false;
BEGIN
  IF public.app_is_seeding() THEN RETURN; END IF;
  IF NOT p_new.is_current OR p_new.state <> 'approved' THEN RETURN; END IF;
  IF p_op = 'INSERT' THEN
    changed := true;
  ELSIF p_old.state IS DISTINCT FROM p_new.state OR p_old.is_current IS DISTINCT FROM p_new.is_current THEN
    changed := true;
  ELSE
    FOR t IN SELECT k.field_code FROM public.register_links k
             JOIN public.link_triggers x ON x.register_key = k.register_key AND x.field_code = k.field_code
             WHERE k.is_active AND x.enabled AND x.register_key = p_new.register_key LOOP
      IF (p_old.data ->> t.field_code) IS DISTINCT FROM (p_new.data ->> t.field_code) THEN changed := true; EXIT; END IF;
    END LOOP;
  END IF;
  IF changed THEN PERFORM public.link_triggers_run_record(p_new.id); END IF;
  RETURN;
END $$;

-- The call is folded into the host trigger function outbound_on_register_record() (z_outbound_record, the same AFTER INSERT OR UPDATE event), so no
-- trigger is added to register_records and the budget of docs/ops/trigger-budget.json stays as it is. The call goes first in the host body (the host has
-- early returns); anchored and idempotent, owner and rights of the host unchanged.
DROP TRIGGER IF EXISTS z_link_trigger_on_change ON register_records;
DO $$
DECLARE def text; pos int;
BEGIN
  def := pg_get_functiondef('public.outbound_on_register_record()'::regprocedure);
  IF position('8011 (F1): evaluate the link triggers' IN def) = 0 THEN
    pos := position(E'\nBEGIN\n' IN def);
    IF pos = 0 THEN RAISE EXCEPTION 'outbound_on_register_record() has no BEGIN to patch'; END IF;
    def := left(def, pos + 6) || E'  -- 8011 (F1): evaluate the link triggers of this record at change time (propose-only; the daily run stays as catch-up)\n'
        || E'  PERFORM public.link_trigger_on_record_change(TG_OP, CASE WHEN TG_OP = ''INSERT'' THEN NULL ELSE OLD END, NEW);\n' || substr(def, pos + 7);
    EXECUTE def;
  END IF;
END $$;

DO $$
BEGIN
  ALTER FUNCTION link_triggers_run_record(uuid) OWNER TO pmis_definer;
  ALTER FUNCTION link_trigger_on_record_change(text, public.register_records, public.register_records) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION link_triggers_run_record(uuid), link_trigger_on_record_change(text, public.register_records, public.register_records) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION link_triggers_run_record(uuid), link_trigger_on_record_change(text, public.register_records, public.register_records) TO pmis_definer;
  -- link_triggers_run_record is internal: only the host trigger function (owner pmis_definer) calls it, so pmis_app gets no EXECUTE.
END $$;
