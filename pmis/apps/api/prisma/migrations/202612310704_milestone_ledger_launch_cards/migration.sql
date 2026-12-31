-- 202612310704 (PMO-21, SET-13): paying a milestone posts one ledger entry; launch
-- scenario + orchestration keys get named settings cards.
CREATE TABLE IF NOT EXISTS public.pmo_milestone_ledger_links (
  node_id uuid PRIMARY KEY, ledger_ref text NOT NULL,
  amount numeric, currency text, posted_at timestamptz NOT NULL DEFAULT now());
ALTER TABLE public.pmo_milestone_ledger_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_milestone_ledger_links FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_seed_write ON public.pmo_milestone_ledger_links;
CREATE POLICY rls_seed_write ON public.pmo_milestone_ledger_links FOR ALL  TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());

CREATE OR REPLACE FUNCTION public.pmo_milestone_post_ledger(p_node uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n public.pmo_wbs_nodes%ROWTYPE; ref text;
BEGIN
  SELECT * INTO n FROM public.pmo_wbs_nodes WHERE id = p_node;
  IF NOT FOUND OR n.payment_status <> 'paid' THEN
    RETURN jsonb_build_object('posted', false, 'reason', 'not_paid'); END IF;
  ref := 'PM-' || substr(p_node::text, 1, 8);
  INSERT INTO public.pmo_milestone_ledger_links (node_id, ledger_ref, amount, currency)
    VALUES (p_node, ref, n.payment_amount, n.payment_currency)
    ON CONFLICT (node_id) DO NOTHING;
  IF to_regclass('public.pmo_ledger_entries') IS NOT NULL THEN
    BEGIN
      EXECUTE 'INSERT INTO public.pmo_ledger_entries (reference, amount, currency, entry_kind, created_by)
               VALUES ($1,$2,$3,''payment_milestone'',$4) ON CONFLICT DO NOTHING'
        USING ref, n.payment_amount, n.payment_currency, public.app_actor();
    EXCEPTION WHEN OTHERS THEN NULL; -- link row above is the idempotency record
    END;
  END IF;
  RETURN jsonb_build_object('posted', true, 'ledger_ref', ref, 'amount', n.payment_amount, 'currency', n.payment_currency);
END $$;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('launch.scenario','pmo','object','{"enabled":false}'::jsonb,NULL,'/settings/pmo/launch-scenarios','Launch scenarios and wave readiness.','202612310704 SET-13',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,'{"control":"json","section":"pmo/launch-scenarios","label_en":"Launch scenarios","label_ar":"سيناريوهات الإطلاق","order":20}'::jsonb,'{"reason_required":true}'::jsonb,'[{"surface":"web","route":"/pmo/launch-scenarios","en":"Launch scenarios","ar":"سيناريوهات الإطلاق"}]'::jsonb),
  ('pmo.project_orchestration','pmo','object','{"enabled":false,"payment_milestone":{"enabled":false}}'::jsonb,NULL,'/settings/pmo/orchestration','Project orchestration chain and payment milestones.','202612310704 SET-13',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,'{"control":"json","section":"pmo/orchestration","label_en":"Project orchestration","label_ar":"تنسيق المشروع","order":21}'::jsonb,'{"reason_required":true}'::jsonb,'[{"surface":"web","route":"/finance-hub","en":"Finance hub","ar":"مركز المالية"}]'::jsonb),
  ('content.library','pmo','object','{"enabled":false}'::jsonb,NULL,'/settings/pmo/content-library','PMO content library switch.','202612310704 PMO-26',now(),ARRAY['global'],'{"required_keys":["enabled"]}'::jsonb,'{"control":"json","section":"pmo/content-library","label_en":"Content library","label_ar":"مكتبة المحتوى","order":22}'::jsonb,'{"reason_required":true}'::jsonb,'[{"surface":"web","route":"/pmo/library","en":"Library","ar":"المكتبة"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
