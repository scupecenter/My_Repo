-- Wave 0 CORE-05/CORE-04: functions the API calls that sham_app may not
-- execute, and RLS-closed tables the API reads directly (empty lists).
-- EXECUTE is granted only to the named existing overloads; read policies
-- require a signed-in actor (screen permission stays enforced in the API
-- and in the definer doors), never USING (true).
SELECT set_config('app.region_ids', '*', true);
DO $$
DECLARE f record;
BEGIN
  FOR f IN
    SELECT p.oid::regprocedure AS sig
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname IN (
       'notif_escalation_tick','automation_flow_conditions_match','link_column_gaps',
       'check_constraint_gaps','delete_retention_matrix','attachment_owner_report',
       'record_lineage','delete_impact_dry_run','mail_send_guard',
       'payment_milestone_validate','pmo_benefit_reviews_due','pmo_in_scope_site',
       'fin_balance','meeting_carry_actions','dashboard_target_policy_state',
       'pmo_plc_governance_settings_state','log_audit_write')
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f.sig);
  END LOOP;
END $$;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'pmo_wbs_nodes','vendor_sla_rules','vendor_scorecards','pmo_risk_responses',
    'pmo_demands','pmo_stage_gate_decisions','pmo_allocations','pmo_budget_cost_class',
    'pmo_funding_sources','pmo_risk_exposure_snapshots','settings_scoped','support_cases',
    'slack_workspaces','activation_packs','activation_pack_runs','automation_flows',
    'wbs_template_nodes','pmo_gate_presets','automation_flow_skips','link_triggers',
    'intake_staged','pmo_demand_project_queue','pmo_milestone_ledger_links'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('GRANT SELECT ON public.%I TO sham_app', t);
      EXECUTE format('DROP POLICY IF EXISTS wave0_actor_read ON public.%I', t);
      EXECUTE format('CREATE POLICY wave0_actor_read ON public.%I FOR SELECT TO sham_app USING (public.app_actor() IS NOT NULL)', t);
    END IF;
  END LOOP;
  FOREACH t IN ARRAY ARRAY['automation_event_outbox','pmo_wbs_nodes','pmo_content_library'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('GRANT INSERT, UPDATE ON public.%I TO sham_app', t);
      EXECUTE format('DROP POLICY IF EXISTS wave0_actor_write ON public.%I', t);
      EXECUTE format('CREATE POLICY wave0_actor_write ON public.%I FOR INSERT TO sham_app WITH CHECK (public.app_actor() IS NOT NULL)', t);
      EXECUTE format('DROP POLICY IF EXISTS wave0_actor_update ON public.%I', t);
      EXECUTE format('CREATE POLICY wave0_actor_update ON public.%I FOR UPDATE TO sham_app USING (public.app_actor() IS NOT NULL) WITH CHECK (public.app_actor() IS NOT NULL)', t);
    END IF;
  END LOOP;
END $$;
