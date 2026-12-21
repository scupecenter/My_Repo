-- ARCH46 43_permission_precedence. Additive, safe to repeat. Mirror: byte-identical in db/sql and prisma migrations.
SELECT set_config('app.region_ids','*',true);

-- Declared decision precedence, highest first, deny always wins over any grant:
--   1 system_admin  2 explicit deny (matrix/profile)  3 delegation (time-boxed, scoped)
--   4 project assignment scope (narrows, never widens)  5 region/zone scope (narrows)
--   6 role matrix/profile grant  7 default deny.
-- app_permission_decision() returns the full ordered trace so the UI can show WHY, and
-- no source outside the caller's own assignments/delegations is ever read (no leakage).
CREATE TABLE IF NOT EXISTS permission_denies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  module_key text NOT NULL, action text NOT NULL,
  reason text NOT NULL, created_by uuid, created_at timestamptz NOT NULL DEFAULT now(),
  valid_from timestamptz NOT NULL DEFAULT now(), valid_to timestamptz,
  UNIQUE (user_id, module_key, action, valid_from));
ALTER TABLE permission_denies ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS permission_denies_self ON permission_denies;
CREATE POLICY permission_denies_self ON permission_denies FOR SELECT
  USING (user_id = public.app_actor() OR coalesce(public.app_actor_is_system_admin(),false));
INSERT INTO settings(key,value,description,updated_at) VALUES
 ('security.permission_precedence','{"order":["system_admin","explicit_deny","delegation","project_scope","region_scope","role_matrix","default_deny"],"deny_wins":true,"show_trace_to":["self","system_admin"]}'::jsonb,
  'ARCH46-43 declared permission decision precedence; changed only by a System Admin with a reason.',now())
ON CONFLICT (key) DO NOTHING;
CREATE OR REPLACE FUNCTION public.app_permission_decision(p_user uuid,p_module text,p_action text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE trace jsonb:='[]'::jsonb; allowed boolean:=false; decided_by text:='default_deny';
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE='insufficient_privilege'; END IF;
  IF public.app_actor() IS DISTINCT FROM p_user AND NOT coalesce(public.app_actor_is_system_admin(),false) THEN
    PERFORM public.wf_err('action_forbidden',jsonb_build_object('detail','Only a System Admin explains someone else''s access.'));
  END IF;
  IF public.app_user_is_system_admin(p_user) THEN
    RETURN jsonb_build_object('allowed',true,'decided_by','system_admin','module',p_module,'action',p_action,
      'trace',jsonb_build_array(jsonb_build_object('step','system_admin','effect','allow')));
  END IF;
  IF EXISTS (SELECT 1 FROM public.permission_denies d WHERE d.user_id=p_user AND d.action=p_action
             AND (d.module_key='*' OR p_module=d.module_key OR p_module LIKE d.module_key||'.%')
             AND d.valid_from<=now() AND (d.valid_to IS NULL OR d.valid_to>now())) THEN
    RETURN jsonb_build_object('allowed',false,'decided_by','explicit_deny','module',p_module,'action',p_action,
      'trace',jsonb_build_array(jsonb_build_object('step','explicit_deny','effect','deny')));
  END IF;
  trace:=trace||jsonb_build_object('step','explicit_deny','effect','none');
  -- Existing resolver already unions delegation + role matrix; project/region scope narrow inside it.
  allowed:=public.app_has_permission(p_user,p_module,p_action::"PermissionAction");
  decided_by:=CASE WHEN allowed THEN 'delegation_or_role_matrix_within_project_and_region_scope' ELSE 'default_deny' END;
  trace:=trace||jsonb_build_object('step','delegation','effect','evaluated')
              ||jsonb_build_object('step','project_scope','effect','narrows_only')
              ||jsonb_build_object('step','region_scope','effect','narrows_only')
              ||jsonb_build_object('step','role_matrix','effect',CASE WHEN allowed THEN 'allow' ELSE 'none' END);
  RETURN jsonb_build_object('allowed',allowed,'decided_by',decided_by,'module',p_module,'action',p_action,'trace',trace,
    'precedence',(SELECT value->'order' FROM public.settings WHERE key='security.permission_precedence'));
END $$;
GRANT EXECUTE ON FUNCTION public.app_permission_decision(uuid,text,text) TO PUBLIC;
