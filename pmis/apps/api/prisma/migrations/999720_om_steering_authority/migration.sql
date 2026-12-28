-- 999720_om_steering_authority: O&M carrier 1 of 8 -- O&M governance unified.
-- Mirror: db/sql/999720_om_steering_authority.sql (byte-identical; check-mirrors.sh enforces it).
-- No O&M decision table and no parallel authority resolver: PAC/FAC/DLP/
-- retention/capex/award/waiver proposals enter steering_* (12340) through
-- steering_route_proposal and resolve through governance.authority_matrix
-- (12705) / steering_authority_resolve (999990). Customer acceptance is
-- evidence on the steering submission, never a second decision record.
-- om.governance is an OFF-by-default activation switch only. Additive and
-- SAFE TO REPEAT; existing authority rows and enabled state are preserved.

SELECT set_config('app.region_ids', '*', true);
DO $$
DECLARE
  om_rows jsonb := '[
    {"kind":"pac","approver_roles":["chair"],"recommender_roles":["pmo_secretary"],"notify_roles":["sponsor","pmo_secretary"],"max_amount":null,"currency":null,"max_schedule_days":null,"tolerance_pct":0,"always_committee":true},
    {"kind":"fac","approver_roles":["chair"],"recommender_roles":["pmo_secretary"],"notify_roles":["sponsor","pmo_secretary"],"max_amount":null,"currency":null,"max_schedule_days":null,"tolerance_pct":0,"always_committee":true},
    {"kind":"dlp_extension","approver_roles":["pmo_manager"],"recommender_roles":["pmo_secretary"],"notify_roles":["sponsor","pmo_secretary"],"max_amount":null,"currency":null,"max_schedule_days":14,"tolerance_pct":0,"always_committee":false},
    {"kind":"retention_release","approver_roles":["chair"],"recommender_roles":["pmo_secretary"],"notify_roles":["sponsor","pmo_secretary"],"max_amount":null,"currency":null,"max_schedule_days":null,"tolerance_pct":0,"always_committee":true},
    {"kind":"capex_approval","approver_roles":["pmo_manager"],"recommender_roles":["pmo_secretary"],"notify_roles":["sponsor","pmo_secretary"],"max_amount":null,"currency":null,"max_schedule_days":14,"tolerance_pct":0,"always_committee":false},
    {"kind":"om_contract_award","approver_roles":["pmo_manager"],"recommender_roles":["pmo_secretary"],"notify_roles":["sponsor","pmo_secretary"],"max_amount":null,"currency":null,"max_schedule_days":14,"tolerance_pct":0,"always_committee":false}
  ]'::jsonb;
  r jsonb;
BEGIN
  IF to_regclass('public.settings') IS NOT NULL THEN
    INSERT INTO public.settings (key, value, description, updated_at)
    VALUES ('om.governance', '{"enabled": false}'::jsonb,
      'O&M governance activation switch (migration 999720); off by default, decisions use steering_* and governance.authority_matrix.', now())
    ON CONFLICT (key) DO UPDATE
      SET value = jsonb_build_object('enabled', coalesce((public.settings.value ->> 'enabled')::boolean, false)),
          description = EXCLUDED.description, updated_at = now();
    -- Add missing O&M kinds to the one authority matrix, preserving every
    -- existing row, tolerance and the enabled flag exactly as configured.
    FOR r IN SELECT value FROM jsonb_array_elements(om_rows) LOOP
      UPDATE public.settings
         SET value = jsonb_set(value, '{rows}', coalesce(value -> 'rows', '[]'::jsonb) || jsonb_build_array(r)),
             updated_at = now()
       WHERE key = 'governance.authority_matrix'
         AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(value -> 'rows', '[]'::jsonb)) x
                          WHERE x ->> 'kind' = r ->> 'kind');
    END LOOP;
  END IF;
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    INSERT INTO public.settings_registry
      (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers)
    VALUES ('om.governance', 'om', 'object', '{"enabled": false}'::jsonb, 'admin_save_setting', '/settings/om-governance',
      'O&M governance activation switch (migration 999720); off by default.', 'settings registry om.governance (999720)', now(), ARRAY['global'],
      '{"required_keys":["enabled"]}'::jsonb,
      '{"control":"json","section":"om","label_en":"O&M governance","label_ar":"حوكمة O&M"}'::jsonb,
      '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
      '[{"surface":"api","route":"om","en":"O&M governance","ar":"حوكمة O&M"}]'::jsonb)
    ON CONFLICT (key) DO UPDATE
      SET default_value = '{"enabled": false}'::jsonb,
          description = EXCLUDED.description, updated_at = now();
    FOR r IN SELECT value FROM jsonb_array_elements(om_rows) LOOP
      UPDATE public.settings_registry
         SET default_value = jsonb_set(default_value, '{rows}', coalesce(default_value -> 'rows', '[]'::jsonb) || jsonb_build_array(r)),
             updated_at = now()
       WHERE key = 'governance.authority_matrix'
         AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(default_value -> 'rows', '[]'::jsonb)) x
                          WHERE x ->> 'kind' = r ->> 'kind');
    END LOOP;
  END IF;
  IF to_regclass('public.audit_log') IS NOT NULL THEN
    INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
    VALUES ('om_governance_applied', 'workflow', NULL,
      jsonb_build_object('migration', 999720, 'settings_key', 'om.governance',
        'decision_owner', 'steering_*', 'authority_owner', 'governance.authority_matrix'),
      'O&M governance unified behind steering_* (migration 999720).');
  END IF;
END $$;

-- O&M kinds are first-class steering kinds (never collapsed to 'other'),
-- so steering_authority_resolve finds their authority_matrix rows.
DO $$ BEGIN
  IF to_regclass('public.steering_submissions') IS NOT NULL THEN
    ALTER TABLE public.steering_submissions DROP CONSTRAINT IF EXISTS steering_submissions_kind_check;
    ALTER TABLE public.steering_submissions ADD CONSTRAINT steering_submissions_kind_check
      CHECK (kind IN ('business_case','charter','plan','report','risk','change','gate_pmbok','gate_prince2','document','other',
                      'pac','fac','dlp_extension','retention_release','capex_approval','om_contract_award','waiver'));
  END IF;
  -- The parallel O&M decision table never merged; if a branch deploy
  -- created it, closure removes it (decisions live on steering_*).
  DROP TABLE IF EXISTS public.om_governance_decisions;
END $$;
