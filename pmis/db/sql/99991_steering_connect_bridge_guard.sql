-- 99991_steering_connect_bridge_guard: Connect-bridge FK and triggers for 12340.
-- Mirror: db/sql/99991_steering_connect_bridge_guard.sql (kept byte-identical).
--
-- Migration 12340_steering_committee replays before 2120_meetings in
-- lexicographic order, so connect_meetings / connect_meeting_participants /
-- connect_meeting_decisions do not exist yet when 12340 runs on a fresh
-- install. 12340 therefore creates steering_meeting_links without the
-- meeting FK and creates the Connect triggers only when the tables already
-- exist (upgraded database). This guard, sorting after every Connect
-- migration, adds the FK and (re)creates the four triggers unconditionally.
-- It defines no function or table and no policy applies to PUBLIC, so the
-- 9997 policy sweep and the 9998 definer-door patch stay final.

ALTER TABLE public.steering_meeting_links
  ADD CONSTRAINT steering_meeting_links_meeting_id_fkey
  FOREIGN KEY (meeting_id) REFERENCES public.connect_meetings (id) ON DELETE CASCADE;

DROP TRIGGER IF EXISTS steering_meeting_minutes_capture ON public.connect_meetings;
CREATE TRIGGER steering_meeting_minutes_capture AFTER UPDATE OF minutes ON public.connect_meetings
  FOR EACH ROW EXECUTE FUNCTION steering_meeting_minutes_trigger();

DROP TRIGGER IF EXISTS steering_meeting_cancel_sync ON public.connect_meetings;
CREATE TRIGGER steering_meeting_cancel_sync AFTER UPDATE OF status ON public.connect_meetings
  FOR EACH ROW WHEN (OLD.status = 'scheduled' AND NEW.status = 'cancelled')
  EXECUTE FUNCTION steering_meeting_cancel_trigger();

DROP TRIGGER IF EXISTS steering_meeting_participant_guard ON public.connect_meeting_participants;
CREATE TRIGGER steering_meeting_participant_guard BEFORE INSERT ON public.connect_meeting_participants
  FOR EACH ROW EXECUTE FUNCTION steering_meeting_participant_guard();

DROP TRIGGER IF EXISTS steering_meeting_decision_guard ON public.connect_meeting_decisions;
CREATE TRIGGER steering_meeting_decision_guard BEFORE INSERT ON public.connect_meeting_decisions
  FOR EACH ROW EXECUTE FUNCTION steering_meeting_decision_guard();

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('steering_connect_bridge_guard_applied', 'setting', 'steering.committee',
        jsonb_build_object('migration', 99991, 'guard_for', 12340),
        'Connect-bridge FK and triggers for steering_meeting_links added after the Connect tables exist (migration 99991 guard for 12340).');

-- Registry, job and reset declarations that 12340 cannot make itself: it
-- replays before the settings registry (9639) and the job registry in
-- lexicographic order, and it classified its tables for data reset without
-- granting the reset role. Declared once here with the seed default; no
-- value change and an admin-set value is untouched.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('steering.committee', 'steering', 'object', '{"enabled":true,"quorum_pct":50,"quorum_min":2,"require_chair_for_quorum":true,"sponsor_votes":false,"secretary_votes":false,"require_pmo_review":true,"require_sponsor_review":false,"require_coi_declaration":true,"allow_delegation":true,"allow_alternate":true,"veto_enabled":true,"veto_roles":["chair"],"veto_delegable":false,"veto_requires_note":true,"veto_override_pct":null,"completeness":{"evidence_pinned":true,"deviation_summary":true,"risks":true,"options":true,"recommendation":true},"decision_due_days":14,"voting_deadline_days":7,"ack_deadline_days":3,"condition_due_days":30,"reminder_days_before":3,"escalate_after_days":3,"membership_warn_days":30,"sign_decision":true,"sign_minutes":true,"notify_members":true,"show_on_mobile":true,"meeting_mode":"async","assurance_level":1,"assurance_floor":0,"chair_weight":1,"tie_break":"none","vice_chair_can_decide":true,"prevent_self_approval":true,"coi_structural_block":true,"nonbinding_requires_quorum":false,"nonbinding_min_represented":1,"on_undecided":"re_present","max_voting_rounds":3,"require_evidence_acceptance":false,"baseline_effect_required":true,"effect_max_attempts":5,"effect_retry_minutes":60,"delegation":{"pmo_max_amount":null,"pmo_max_schedule_days":14,"currency":null,"kinds_always_committee":["gate_pmbok","gate_prince2"],"tolerance_pct":0},"channels":{"default":["in_app"]},"automation":{"auto_triage":true,"auto_notify":true,"auto_close_round":true,"auto_escalate":true,"auto_generate_tasks":true,"auto_follow_up":true,"auto_close_decision":true,"auto_escalate_exception":true,"auto_re_present":true,"auto_ack_escalation":true,"auto_effect_retry":true,"auto_baseline_effect":true},"connect_bridge":{"enabled":true,"allow_formal_meeting":true,"meeting_required":false,"default_provider":"none","meeting_duration_minutes":60,"invite_presenter":true,"invite_sponsor":true,"invite_observers":true,"invite_alternates_delegates":true,"minutes_as_evidence":true,"decision_alert_enabled":true,"external_alert_enabled":true,"alert_payload":"alert_link_only","alert_retry_days":7,"alert_channels":["webhook","email","chat","whatsapp","sms","telegram","custom"],"alert_events":["steering_decision","steering_decision_suspended"]},"version":0}'::jsonb, 'steering_settings_save', '/steering-committee', 'Steering committee global defaults (migration 12340): quorum, delegation, completeness, deadlines, automation and the Connect bridge; scoped overrides live in steering_committee_settings.',
   'steering connect bridge guard (99991): key seeded by 12340 before the settings registry, declared with its seed default', now(), ARRAY['global'], '{"required_keys":["enabled","quorum_pct","quorum_min","delegation","automation","connect_bridge","version"]}'::jsonb, '{"control":"json","section":"steering","label_en":"Steering committee","label_ar":"اللجنة العليا","order":100}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/steering-committee","en":"Steering committee screen","ar":"شاشة اللجنة العليا"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.job_registry (code, label_en, label_ar, cadence) VALUES ('steering_committee', 'Steering committee automation (deadlines, reminders, effect retry)', 'أتمتة اللجنة العليا (مهل وتذكير وإعادة إيصال الأثر)', 'hourly')
ON CONFLICT (code) DO NOTHING;

DO $$ DECLARE t text; r text; BEGIN
  FOREACH t IN ARRAY ARRAY['steering_committees','steering_committee_members','steering_committee_settings','steering_settings_history','steering_submissions','steering_evidence','steering_reviews','steering_votes','steering_decisions','steering_actions','steering_effects','steering_events','steering_acknowledgements','steering_responses','steering_notifications','steering_meeting_links','steering_connect_alerts','steering_connect_alert_deliveries'] LOOP
    FOREACH r IN ARRAY ARRAY['sham_reset_owner','pmis_reset_owner'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT SELECT, UPDATE, DELETE ON public.%I TO %I', t, r);
      END IF;
    END LOOP;
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_reset', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR ALL TO %s USING (true) WITH CHECK (true)', t || '_reset', t,
      (SELECT string_agg(quote_ident(x), ', ') FROM unnest(ARRAY['sham_reset_owner','pmis_reset_owner']) AS x JOIN pg_roles ON rolname = x));
  END LOOP;
END $$;
