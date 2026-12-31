-- 202612312403_link09_event_registry
-- Mirror: db/sql/202612312403_link09_event_registry.sql (byte-identical). Additive, safe to repeat.
SELECT set_config('app.region_ids','*',true);

-- LINK-09: one event registry is the only list offered to the admin and
-- the only list emitters may use. Key (source,event) with AR/EN labels and
-- subject fields. Seeded pairs below plus discovery: every literal
-- automation_emit_event('source','event',...) in a public function body
-- (methodology, governance, change_control, steering, quality, warehouse,
-- support, updater, what_if, qr_labels, link_trigger, link_rules, ai and
-- the rest) is registered by automation_event_registry_refresh(), which
-- also promotes pairs seen in the unknown log. Unknown pairs at emit are
-- logged, never swallowed; unknown pairs at save are refused by the API.
CREATE TABLE IF NOT EXISTS public.automation_event_registry (
  source text NOT NULL, event text NOT NULL,
  label_en text NOT NULL, label_ar text NOT NULL,
  subject_fields jsonb NOT NULL DEFAULT '[]'::jsonb,
  alias_of text,
  PRIMARY KEY (source,event));
ALTER TABLE public.automation_event_registry ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_event_registry FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='automation_event_registry' AND policyname='rls_seed_write') THEN
    CREATE POLICY rls_seed_write ON public.automation_event_registry FOR ALL TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
  END IF;
END $$;
REVOKE ALL ON public.automation_event_registry FROM PUBLIC;

CREATE TABLE IF NOT EXISTS public.automation_event_unknown_log (
  source text NOT NULL, event text NOT NULL,
  first_seen timestamptz NOT NULL DEFAULT now(), last_seen timestamptz NOT NULL DEFAULT now(),
  seen_count bigint NOT NULL DEFAULT 1,
  PRIMARY KEY (source,event));
ALTER TABLE public.automation_event_unknown_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_event_unknown_log FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='automation_event_unknown_log' AND policyname='rls_seed_write') THEN
    CREATE POLICY rls_seed_write ON public.automation_event_unknown_log FOR ALL TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
  END IF;
END $$;
REVOKE ALL ON public.automation_event_unknown_log FROM PUBLIC;

INSERT INTO public.automation_event_registry(source,event,label_en,label_ar,subject_fields,alias_of) VALUES
  ('pmo','pmo.gate_decided','pmo pmo gate decided','مكتب إدارة المشاريع — pmo gate decided','["project_id", "portfolio_id", "programme_id", "decision_id"]'::jsonb,NULL),
  ('pmo','project.changed','pmo project changed','مكتب إدارة المشاريع — project changed','["project_id", "portfolio_id", "programme_id", "decision_id"]'::jsonb,NULL),
  ('pmo','portfolio.changed','pmo portfolio changed','مكتب إدارة المشاريع — portfolio changed','["project_id", "portfolio_id", "programme_id", "decision_id"]'::jsonb,NULL),
  ('pmo','programme.changed','pmo programme changed','مكتب إدارة المشاريع — programme changed','["project_id", "portfolio_id", "programme_id", "decision_id"]'::jsonb,NULL),
  ('pmo','plc.stage_transitioned','pmo plc stage transitioned','مكتب إدارة المشاريع — plc stage transitioned','["project_id", "portfolio_id", "programme_id", "decision_id"]'::jsonb,NULL),
  ('pmo','pmo.deleted','pmo pmo deleted','مكتب إدارة المشاريع — pmo deleted','["project_id", "portfolio_id", "programme_id", "decision_id"]'::jsonb,NULL),
  ('pmo','demand_accepted','pmo demand accepted','مكتب إدارة المشاريع — demand accepted','["project_id", "portfolio_id", "programme_id", "decision_id"]'::jsonb,NULL),
  ('approval','approval.changed','approval approval changed','الاعتماد — approval changed','["subject_id", "record_id", "project_id"]'::jsonb,NULL),
  ('approval','approval.deleted','approval approval deleted','الاعتماد — approval deleted','["subject_id", "record_id", "project_id"]'::jsonb,NULL),
  ('task','task.changed','task task changed','المهمة — task changed','["subject_id", "record_id", "project_id"]'::jsonb,NULL),
  ('task','task.deleted','task task deleted','المهمة — task deleted','["subject_id", "record_id", "project_id"]'::jsonb,NULL),
  ('register','created','register created','السجل — created','["register_key", "record_id", "entity_id", "field", "state", "site_id", "project_id", "region_id"]'::jsonb,NULL),
  ('register','updated','register updated','السجل — updated','["register_key", "record_id", "entity_id", "field", "state", "site_id", "project_id", "region_id"]'::jsonb,NULL),
  ('register','deleted','register deleted','السجل — deleted','["register_key", "record_id", "entity_id", "field", "state", "site_id", "project_id", "region_id"]'::jsonb,NULL),
  ('register','approved','register approved','السجل — approved','["register_key", "record_id", "entity_id", "field", "state", "site_id", "project_id", "region_id"]'::jsonb,NULL),
  ('register','voided','register voided','السجل — voided','["register_key", "record_id", "entity_id", "field", "state", "site_id", "project_id", "region_id"]'::jsonb,NULL),
  ('register','submitted','register submitted','السجل — submitted','["register_key", "record_id", "entity_id", "field", "state", "site_id", "project_id", "region_id"]'::jsonb,NULL),
  ('register','rejected','register rejected','السجل — rejected','["register_key", "record_id", "entity_id", "field", "state", "site_id", "project_id", "region_id"]'::jsonb,NULL),
  ('register','triaged','register triaged','السجل — triaged','["register_key", "record_id", "entity_id", "field", "state", "site_id", "project_id", "region_id"]'::jsonb,NULL),
  ('register','field_changed','register field changed','السجل — field changed','["register_key", "record_id", "entity_id", "field", "state", "site_id", "project_id", "region_id"]'::jsonb,NULL),
  ('finance','finance.changed','finance finance changed','المالية — finance changed','["subject_id", "record_id", "project_id"]'::jsonb,NULL),
  ('finance','finance.deleted','finance finance deleted','المالية — finance deleted','["subject_id", "record_id", "project_id"]'::jsonb,NULL),
  ('integration','integration.changed','integration integration changed','التكامل — integration changed','["subject_id", "record_id", "project_id"]'::jsonb,NULL),
  ('integration','integration.deleted','integration integration deleted','التكامل — integration deleted','["subject_id", "record_id", "project_id"]'::jsonb,NULL),
  ('notification','notification.created','notification notification created','الإشعار — notification created','["subject_id", "record_id", "project_id"]'::jsonb,NULL),
  ('notification','notification.changed','notification notification changed','الإشعار — notification changed','["subject_id", "record_id", "project_id"]'::jsonb,NULL),
  ('notification','notification.deleted','notification notification deleted','الإشعار — notification deleted','["subject_id", "record_id", "project_id"]'::jsonb,NULL),
  ('report','report.changed','report report changed','التقرير — report changed','["subject_id", "record_id", "project_id"]'::jsonb,NULL),
  ('report','report.deleted','report report deleted','التقرير — report deleted','["subject_id", "record_id", "project_id"]'::jsonb,NULL),
  ('document','document.changed','document document changed','المستند — document changed','["subject_id", "record_id", "project_id"]'::jsonb,NULL),
  ('document','document.deleted','document document deleted','المستند — document deleted','["subject_id", "record_id", "project_id"]'::jsonb,NULL),
  ('calendar','calendar.changed','calendar calendar changed','التقويم — calendar changed','["subject_id", "record_id", "project_id"]'::jsonb,NULL),
  ('calendar','calendar.deleted','calendar calendar deleted','التقويم — calendar deleted','["subject_id", "record_id", "project_id"]'::jsonb,NULL),
  ('settings','settings_changed','settings settings changed','الإعدادات — settings changed','["subject_id", "record_id", "project_id"]'::jsonb,NULL),
  ('daily_plan','daily_plan.changed','daily plan daily plan changed','الخطة اليومية — daily plan changed','["subject_id", "record_id", "project_id"]'::jsonb,NULL),
  ('daily_plan','daily_plan.deleted','daily plan daily plan deleted','الخطة اليومية — daily plan deleted','["subject_id", "record_id", "project_id"]'::jsonb,NULL),
  ('methodology','linkage_settings_updated','methodology linkage settings updated','المنهجية — linkage settings updated','["project_id", "ceremony_id", "handover_batch_id", "sprint_id"]'::jsonb,NULL),
  ('methodology','ceremony_linked','methodology ceremony linked','المنهجية — ceremony linked','["project_id", "ceremony_id", "handover_batch_id", "sprint_id"]'::jsonb,NULL),
  ('methodology','ceremony_output_proposed','methodology ceremony output proposed','المنهجية — ceremony output proposed','["project_id", "ceremony_id", "handover_batch_id", "sprint_id"]'::jsonb,NULL),
  ('methodology','ceremony_output_confirmed','methodology ceremony output confirmed','المنهجية — ceremony output confirmed','["project_id", "ceremony_id", "handover_batch_id", "sprint_id"]'::jsonb,NULL),
  ('methodology','ceremony_output_converted','methodology ceremony output converted','المنهجية — ceremony output converted','["project_id", "ceremony_id", "handover_batch_id", "sprint_id"]'::jsonb,NULL),
  ('methodology','custody_transfer_created','methodology custody transfer created','المنهجية — custody transfer created','["project_id", "ceremony_id", "handover_batch_id", "sprint_id"]'::jsonb,NULL),
  ('methodology','custody_transfer_accepted','methodology custody transfer accepted','المنهجية — custody transfer accepted','["project_id", "ceremony_id", "handover_batch_id", "sprint_id"]'::jsonb,NULL),
  ('methodology','wip_exceeded','methodology wip exceeded','المنهجية — wip exceeded','["project_id", "ceremony_id", "handover_batch_id", "sprint_id"]'::jsonb,NULL),
  ('methodology','item_aging','methodology item aging','المنهجية — item aging','["project_id", "ceremony_id", "handover_batch_id", "sprint_id"]'::jsonb,NULL),
  ('methodology','sprint_ending','methodology sprint ending','المنهجية — sprint ending','["project_id", "ceremony_id", "handover_batch_id", "sprint_id"]'::jsonb,NULL),
  ('methodology','gate_output_due','methodology gate output due','المنهجية — gate output due','["project_id", "ceremony_id", "handover_batch_id", "sprint_id"]'::jsonb,NULL),
  ('methodology','handover_due','methodology handover due','المنهجية — handover due','["project_id", "ceremony_id", "handover_batch_id", "sprint_id"]'::jsonb,NULL),
  ('methodology','hybrid_tolerance_exceeded','methodology hybrid tolerance exceeded','المنهجية — hybrid tolerance exceeded','["project_id", "ceremony_id", "handover_batch_id", "sprint_id"]'::jsonb,NULL),
  ('methodology','sla_breached','methodology sla breached','المنهجية — sla breached','["project_id", "ceremony_id", "handover_batch_id", "sprint_id"]'::jsonb,NULL),
  ('methodology','methodology.settings_updated','methodology methodology settings updated','المنهجية — methodology settings updated','["project_id", "ceremony_id", "handover_batch_id", "sprint_id"]'::jsonb,NULL),
  ('methodology','methodology.project_updated','methodology methodology project updated','المنهجية — methodology project updated','["project_id", "ceremony_id", "handover_batch_id", "sprint_id"]'::jsonb,NULL),
  ('methodology','methodology.wip_exceeded','methodology methodology wip exceeded','المنهجية — methodology wip exceeded','["project_id", "ceremony_id", "handover_batch_id", "sprint_id"]'::jsonb,NULL),
  ('methodology','methodology.sprint_closed','methodology methodology sprint closed','المنهجية — methodology sprint closed','["project_id", "ceremony_id", "handover_batch_id", "sprint_id"]'::jsonb,NULL),
  ('governance','governance.policy_updated','governance governance policy updated','الحوكمة — governance policy updated','["subject_id", "record_id", "project_id"]'::jsonb,NULL),
  ('scheduler','loop_failed','scheduler loop failed','المجدول — loop failed','["code", "error"]'::jsonb,NULL),
  ('link_trigger','proposal_applied','link trigger proposal applied','محفز الروابط — proposal applied','["subject_id", "record_id", "project_id"]'::jsonb,NULL),
  ('link_rules','link_rule_approval','link rules link rule approval','قواعد الروابط — link rule approval','["subject_id", "record_id", "project_id"]'::jsonb,NULL),
  ('methodology','handover_batch_planned','methodology handover batch planned','المنهجية — handover batch planned','["project_id", "ceremony_id", "handover_batch_id", "sprint_id"]'::jsonb,NULL),
  ('methodology','handover_batch_ready','methodology handover batch ready','المنهجية — handover batch ready','["project_id", "ceremony_id", "handover_batch_id", "sprint_id"]'::jsonb,NULL),
  ('methodology','handover_batch_accepted','methodology handover batch accepted','المنهجية — handover batch accepted','["project_id", "ceremony_id", "handover_batch_id", "sprint_id"]'::jsonb,NULL),
  ('methodology','handover_batch_handed_over','methodology handover batch handed over','المنهجية — handover batch handed over','["project_id", "ceremony_id", "handover_batch_id", "sprint_id"]'::jsonb,NULL),
  ('methodology','handover_batch_rejected','methodology handover batch rejected','المنهجية — handover batch rejected','["project_id", "ceremony_id", "handover_batch_id", "sprint_id"]'::jsonb,NULL),
  ('methodology','methodology.release_planned','methodology methodology release planned','المنهجية — methodology release planned','["project_id", "ceremony_id", "handover_batch_id", "sprint_id"]'::jsonb,NULL),
  ('methodology','methodology.release_ready','methodology methodology release ready','المنهجية — methodology release ready','["project_id", "ceremony_id", "handover_batch_id", "sprint_id"]'::jsonb,NULL),
  ('methodology','methodology.release_released','methodology methodology release released','المنهجية — methodology release released','["project_id", "ceremony_id", "handover_batch_id", "sprint_id"]'::jsonb,NULL),
  ('methodology','methodology.release_handed_over','methodology methodology release handed over','المنهجية — methodology release handed over','["project_id", "ceremony_id", "handover_batch_id", "sprint_id"]'::jsonb,NULL),
  ('methodology','methodology.release_cancelled','methodology methodology release cancelled','المنهجية — methodology release cancelled','["project_id", "ceremony_id", "handover_batch_id", "sprint_id"]'::jsonb,NULL),
  ('qr_labels','qr_label_created','qr labels qr label created','ملصقات QR — qr label created','["subject_id", "record_id", "project_id"]'::jsonb,NULL),
  ('qr_labels','qr_label_rotated','qr labels qr label rotated','ملصقات QR — qr label rotated','["subject_id", "record_id", "project_id"]'::jsonb,NULL),
  ('qr_labels','qr_label_revoked','qr labels qr label revoked','ملصقات QR — qr label revoked','["subject_id", "record_id", "project_id"]'::jsonb,NULL),
  ('qr_labels','qr_scan_denied','qr labels qr scan denied','ملصقات QR — qr scan denied','["subject_id", "record_id", "project_id"]'::jsonb,NULL),
  ('qr_labels','qr_scanned','qr labels qr scanned','ملصقات QR — qr scanned','["subject_id", "record_id", "project_id"]'::jsonb,NULL),
  ('what_if','what_if.created','what if what if created','ماذا لو — what if created','["subject_id", "record_id", "project_id"]'::jsonb,NULL),
  ('what_if','what_if.updated','what if what if updated','ماذا لو — what if updated','["subject_id", "record_id", "project_id"]'::jsonb,NULL),
  ('what_if','what_if.simulated','what if what if simulated','ماذا لو — what if simulated','["subject_id", "record_id", "project_id"]'::jsonb,NULL),
  ('what_if','what_if.approved','what if what if approved','ماذا لو — what if approved','["subject_id", "record_id", "project_id"]'::jsonb,NULL),
  ('what_if','what_if.rejected','what if what if rejected','ماذا لو — what if rejected','["subject_id", "record_id", "project_id"]'::jsonb,NULL),
  ('what_if','what_if.rejected_stale','what if what if rejected stale','ماذا لو — what if rejected stale','["subject_id", "record_id", "project_id"]'::jsonb,NULL),
  ('what_if','what_if.applied','what if what if applied','ماذا لو — what if applied','["subject_id", "record_id", "project_id"]'::jsonb,NULL),
  ('what_if','what_if.archived','what if what if archived','ماذا لو — what if archived','["subject_id", "record_id", "project_id"]'::jsonb,NULL),
  ('what_if','what_if.hidden','what if what if hidden','ماذا لو — what if hidden','["subject_id", "record_id", "project_id"]'::jsonb,NULL),
  ('register','register.created','register register created','السجل — register created','["register_key", "record_id", "entity_id", "field", "state", "site_id", "project_id", "region_id"]'::jsonb,'created'),
  ('register','register.updated','register register updated','السجل — register updated','["register_key", "record_id", "entity_id", "field", "state", "site_id", "project_id", "region_id"]'::jsonb,'updated'),
  ('register','register.deleted','register register deleted','السجل — register deleted','["register_key", "record_id", "entity_id", "field", "state", "site_id", "project_id", "region_id"]'::jsonb,'deleted'),
  ('register','returned','register returned','السجل — returned','["register_key", "record_id", "entity_id", "field", "state", "site_id", "project_id", "region_id"]'::jsonb,'rejected')
ON CONFLICT (source,event) DO UPDATE SET label_en=EXCLUDED.label_en,label_ar=EXCLUDED.label_ar,
  subject_fields=EXCLUDED.subject_fields,alias_of=EXCLUDED.alias_of;

CREATE OR REPLACE FUNCTION public.automation_event_registry_refresh()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE n int := 0; m int := 0;
BEGIN
  -- grant-gate: System Admin screen or a named job only.
  IF NOT (public.app_is_seeding() OR public.app_actor_is_system_admin()
          OR public.app_ctx_get('job_name') IS NOT NULL) THEN
    RAISE EXCEPTION 'permission denied' USING ERRCODE='insufficient_privilege';
  END IF;
  WITH found AS (
    SELECT DISTINCT (regexp_matches(p.prosrc,
      'automation_emit_event\(\s*''([a-z][a-z0-9_]*)''\s*,\s*''([a-z][a-z0-9_.]*)''','g'))[1] AS source,
      (regexp_matches(p.prosrc,
      'automation_emit_event\(\s*''([a-z][a-z0-9_]*)''\s*,\s*''([a-z][a-z0-9_.]*)''','g'))[2] AS event
    FROM pg_proc p JOIN pg_namespace ns ON ns.oid=p.pronamespace
    WHERE ns.nspname='public' AND p.prosrc LIKE '%automation_emit_event%')
  INSERT INTO public.automation_event_registry(source,event,label_en,label_ar,subject_fields)
  SELECT source,event,replace(source,'_',' ')||' '||replace(replace(event,'.',' '),'_',' '),
         source||' — '||replace(replace(event,'.',' '),'_',' '),
         '["subject_id","record_id","project_id"]'::jsonb
  FROM found
  WHERE event NOT LIKE '%\_' AND event NOT LIKE '%.'
  ON CONFLICT (source,event) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  INSERT INTO public.automation_event_registry(source,event,label_en,label_ar,subject_fields)
  SELECT source,event,replace(source,'_',' ')||' '||replace(replace(event,'.',' '),'_',' '),
         source||' — '||replace(replace(event,'.',' '),'_',' '),
         '["subject_id","record_id","project_id"]'::jsonb
  FROM public.automation_event_unknown_log
  ON CONFLICT (source,event) DO NOTHING;
  GET DIAGNOSTICS m = ROW_COUNT;
  RETURN jsonb_build_object('discovered',n,'promoted_unknown',m,
    'total',(SELECT count(*) FROM public.automation_event_registry));
END $$;
SELECT public.automation_event_registry_refresh();

CREATE OR REPLACE FUNCTION public.automation_event_canonical(p_source text,p_event text)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT coalesce(alias_of,event) FROM public.automation_event_registry
   WHERE source=p_source AND event=p_event $$;

CREATE OR REPLACE FUNCTION public.automation_event_registry_json()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  -- grant-gate: System Admin screen or a named job only.
  IF NOT (public.app_is_seeding() OR public.app_actor_is_system_admin()
          OR public.app_ctx_get('job_name') IS NOT NULL) THEN
    RAISE EXCEPTION 'permission denied' USING ERRCODE='insufficient_privilege';
  END IF;
  RETURN (
  SELECT jsonb_build_object(
    'items',coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.source,r.event),'[]'::jsonb),
    'sources',coalesce((SELECT jsonb_agg(DISTINCT source ORDER BY source)
                         FROM public.automation_event_registry WHERE alias_of IS NULL),'[]'::jsonb),
    'unknown',coalesce((SELECT jsonb_agg(to_jsonb(u) ORDER BY u.last_seen DESC)
                         FROM public.automation_event_unknown_log u),'[]'::jsonb))
  FROM public.automation_event_registry r WHERE r.alias_of IS NULL);
END $$;

-- Log unknown pairs at emit (outbox intake path), never swallow them.
CREATE OR REPLACE FUNCTION public.automation_event_unknown_trg()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  IF public.automation_event_canonical(NEW.source,NEW.event) IS NULL THEN
    INSERT INTO public.automation_event_unknown_log(source,event)
    VALUES (NEW.source,NEW.event)
    ON CONFLICT (source,event) DO UPDATE SET last_seen=now(),
      seen_count=public.automation_event_unknown_log.seen_count+1;
    RAISE WARNING 'automation event not in registry: %/%',NEW.source,NEW.event;
  END IF;
  RETURN NEW;
END $$;
DO $$ BEGIN
  IF to_regclass('public.automation_event_outbox') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS automation_event_unknown_trg ON public.automation_event_outbox;
    CREATE TRIGGER automation_event_unknown_trg BEFORE INSERT ON public.automation_event_outbox
      FOR EACH ROW EXECUTE FUNCTION public.automation_event_unknown_trg();
  END IF;
END $$;

CREATE OR REPLACE FUNCTION reg_emit_change_row(p_op text, p_old public.register_records, p_new public.register_records)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  ev text; subj jsonb; dedupe text; prior text; proj uuid;
BEGIN
  IF public.app_is_seeding() THEN RETURN; END IF;
  -- LINK-05: no flag early-return and no swallowed emit failure.
  IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NULL THEN RETURN; END IF;
  IF p_op = 'INSERT' THEN
    ev := 'created';
  ELSE
    IF p_old.data IS NOT DISTINCT FROM p_new.data AND p_old.state IS NOT DISTINCT FROM p_new.state
       AND p_old.record_type IS NOT DISTINCT FROM p_new.record_type
       AND p_old.site_id IS NOT DISTINCT FROM p_new.site_id THEN
      RETURN;
    END IF;
    ev := CASE WHEN p_new.state = 'approved' AND p_old.state IS DISTINCT FROM 'approved' THEN 'approved'
               WHEN p_new.state = 'voided' AND p_old.state IS DISTINCT FROM 'voided' THEN 'voided'
               ELSE 'updated' END;
  END IF;
  SELECT s.project_id INTO proj FROM public.sites s WHERE s.id = p_new.site_id;
  subj := jsonb_build_object(
    'register_key', p_new.register_key, 'record_type', p_new.record_type,
    'record_id', p_new.entity_id::text, 'version_id', p_new.id::text,
    'version_no', p_new.version_no, 'version', p_new.version, 'state', p_new.state,
    'site_id', p_new.site_id::text, 'region_id', p_new.region_id,
    'project_id', proj::text, 'is_global', p_new.is_global);
  dedupe := 'register:' || p_new.register_key || ':' || p_new.entity_id::text || ':' || p_new.id::text
            || ':v' || p_new.version::text || ':' || ev || ':'
            || md5(coalesce(p_new.data::text, '') || '|' || p_new.state || '|' || coalesce(p_new.record_type, ''));
  subj := subj || jsonb_build_object('occurrence_key', dedupe,
    'actor', CASE WHEN p_new.origin ? 'automation'
                  THEN 'automation_flow:' || coalesce(p_new.origin -> 'automation' ->> 'flow_id', '')
                  WHEN p_new.origin ? 'link_rule' THEN 'link_rule'
                  WHEN p_new.origin ? 'wh_auto' THEN 'wh_auto' END,
    'correlation_id', coalesce(p_new.origin -> 'automation' ->> 'correlation_id',
                               p_new.origin -> 'link_rule' ->> 'correlation_id'),
    'hop_depth', CASE WHEN p_new.origin = '{}'::jsonb THEN 0
                      ELSE coalesce((p_new.origin -> 'automation' ->> 'hop_depth')::int,
                                    (p_new.origin -> 'link_rule' ->> 'hop_depth')::int, 0) + 1 END);
  prior := coalesce(current_setting('app.automation_emit', true), '');
  BEGIN
    PERFORM public.automation_emit_event('register', ev, subj, dedupe);
  EXCEPTION WHEN OTHERS THEN
    PERFORM public.site_hub_record_emit_failure('register', ev, subj, dedupe, SQLERRM);
  END;
  -- LINK-09: one field_changed per changed field, so a rule on a field
  -- fires for exactly that field.
  IF p_op = 'UPDATE' THEN
    DECLARE fld text;
    BEGIN
      FOR fld IN
        SELECT k FROM (
          SELECT jsonb_object_keys(coalesce(p_new.data,'{}'::jsonb) || coalesce(p_old.data,'{}'::jsonb)) AS k
          UNION
          SELECT jsonb_object_keys(coalesce(p_new.custom,'{}'::jsonb) || coalesce(p_old.custom,'{}'::jsonb))
        ) keys
        WHERE coalesce(p_old.data -> k, p_old.custom -> k) IS DISTINCT FROM coalesce(p_new.data -> k, p_new.custom -> k)
      LOOP
        BEGIN
          PERFORM public.automation_emit_event('register', 'field_changed',
            subj || jsonb_build_object('field', fld, 'event', 'field_changed'),
            dedupe || ':field:' || fld);
        EXCEPTION WHEN OTHERS THEN
          PERFORM public.site_hub_record_emit_failure('register', 'field_changed',
            subj || jsonb_build_object('field', fld), dedupe || ':field:' || fld, SQLERRM);
        END;
      END LOOP;
    END;
  END IF;
  PERFORM set_config('app.automation_emit', prior, true);
END $$;


DO $$ DECLARE r text; f text; BEGIN
  FOREACH f IN ARRAY ARRAY['automation_event_registry_refresh()','automation_event_canonical(text,text)',
      'automation_event_registry_json()','automation_event_unknown_trg()'] LOOP
    IF to_regprocedure('public.'||f) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
