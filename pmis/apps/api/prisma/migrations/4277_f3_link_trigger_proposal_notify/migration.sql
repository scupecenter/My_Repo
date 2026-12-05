-- 4277_f3_link_trigger_proposal_notify: F3 — a link-trigger proposal's notification is deduplicated per proposal, not per user.
-- Mirror: db/sql/4277_f3_link_trigger_proposal_notify.sql (kept byte-identical).
--
-- F3 (deep-review-52-execute-list, area-4 triggers): link_triggers_run() notified an entry holder only when they had NO unread
-- notification with the title 'Proposed update from a linked record' — one unread notification swallowed every later proposal's
-- notification to that user, because the guard carried no proposal or target identity (contrast alert_rule_notify, 0342:157-160,
-- which dedupes by (rule, period, target) in alert_rule_fires).
-- Fix: one notification row per proposal. A proposal is inserted exactly once — link_trigger_pending() excludes rows that already
-- have a proposal, and the INSERT is ON CONFLICT (trigger_id, source_record) DO NOTHING — and the notification is written only
-- inside IF FOUND, i.e. only for a freshly inserted proposal. The per-user title guard is therefore removed: each new proposal
-- notifies each entry holder once, a second run notifies nobody again, and no proposal is ever swallowed by an earlier unread one.
-- No table, no column, no grant and no permission is changed; the notification row itself (kind, title, body, link) is unchanged.
-- Additive and idempotent: CREATE OR REPLACE of one function; re-running changes nothing.

-- The daily run: writes the proposals of every enabled trigger (at most 500 per trigger and run), one in-app notification per entry holder and proposal, and one
-- audit row per trigger that proposed something (the system, via job). A second run adds nothing (the proposal is unique per trigger and source version).
CREATE OR REPLACE FUNCTION link_triggers_run() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE t record; r record; n integer; total integer := 0; h record; tr text;
BEGIN
  FOR t IN SELECT x.id, x.register_key, x.field_code, x.target_field, k.target_register FROM public.link_triggers x
           JOIN public.register_links k ON k.register_key = x.register_key AND k.field_code = x.field_code AND k.is_active WHERE x.enabled ORDER BY x.register_key, x.field_code, x.target_field LOOP
    n := 0;
    FOR r IN SELECT * FROM public.link_trigger_pending(t.id) LIMIT 500 LOOP
      INSERT INTO public.link_trigger_proposals (trigger_id, source_record, target_entity, target_record, target_register, target_field, before_value, after_value)
      VALUES (t.id, r.source_record, r.target_entity, r.target_record, r.target_register, t.target_field, r.before_value, r.after_value)
      ON CONFLICT (trigger_id, source_record) DO NOTHING;
      IF FOUND THEN
        n := n + 1;
        FOR h IN SELECT DISTINCT e.user_id FROM public.reg_entry_holders(r.target_register, r.target_region) e LOOP
          -- F3 (4277): one notification per proposal. A proposal is inserted exactly once — link_trigger_pending() excludes
          -- rows that already have a proposal and the INSERT above is ON CONFLICT (trigger_id, source_record) DO NOTHING —
          -- and this INSERT runs only inside IF FOUND, i.e. only for a freshly inserted proposal. The old per-user title
          -- guard (no unread notification with this title) swallowed every later proposal's notification while one unread
          -- notification existed; it is removed, so each new proposal notifies each entry holder once and a second run
          -- notifies nobody again.
          INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
          VALUES (h.user_id, 'in_app', 'alert_rule', 'Proposed update from a linked record',
                  'A linked record changed. Review the proposed new version of ' || coalesce(r.target_code, r.target_register) || ' (' || t.target_field || ').', '/link-proposals',
                  (SELECT d.module_key FROM public.register_definitions d WHERE d.register_key = r.target_register));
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
