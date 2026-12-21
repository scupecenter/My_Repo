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
-- Explicit-deny management doors (ARCH46-43 wiring): the deny source of the precedence is
-- administered from the existing permissions screen (Profiles), System Admin only, every
-- change with a reason and an audit row. A deny never grants anything; revoking ends it now
-- (valid_to = now) and keeps the row as history.
CREATE OR REPLACE FUNCTION public.admin_permission_denies_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL OR NOT coalesce(public.app_actor_is_system_admin(),false) THEN
    RAISE EXCEPTION 'Only a System Admin lists explicit permission denies.' USING ERRCODE='insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('items', coalesce((SELECT jsonb_agg(row ORDER BY row->>'created_at' DESC) FROM (
    SELECT jsonb_build_object('id',d.id,'user_id',d.user_id,'user_name',u.display_name,'user_email',u.email,
      'module_key',d.module_key,'action',d.action,'reason',d.reason,'valid_from',d.valid_from,'valid_to',d.valid_to,
      'active',(d.valid_from<=now() AND (d.valid_to IS NULL OR d.valid_to>now())),'created_at',d.created_at) AS row
    FROM public.permission_denies d JOIN public.users u ON u.id=d.user_id
    ORDER BY d.created_at DESC LIMIT 200) q),'[]'::jsonb));
END $$;
CREATE OR REPLACE FUNCTION public.admin_permission_deny_save(p_user uuid,p_module text,p_action text,p_reason text,p_valid_to timestamptz DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE rid uuid;
BEGIN
  IF public.app_actor() IS NULL OR NOT coalesce(public.app_actor_is_system_admin(),false) THEN
    RAISE EXCEPTION 'Only a System Admin saves an explicit permission deny.' USING ERRCODE='insufficient_privilege';
  END IF;
  IF p_reason IS NULL OR length(btrim(p_reason))<3 THEN
    RAISE EXCEPTION 'A reason of at least 3 characters is required.' USING ERRCODE='22023';
  END IF;
  IF p_module !~ '^(\*|[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)*)$' OR p_action !~ '^[a-z_]+$' THEN
    RAISE EXCEPTION 'Invalid module or action.' USING ERRCODE='22023';
  END IF;
  IF p_valid_to IS NOT NULL AND p_valid_to<=now() THEN
    RAISE EXCEPTION 'The deny end must be in the future.' USING ERRCODE='22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id=p_user) THEN
    RAISE EXCEPTION 'No such user.' USING ERRCODE='22023';
  END IF;
  INSERT INTO public.permission_denies(user_id,module_key,action,reason,created_by,valid_to)
  VALUES(p_user,p_module,p_action,btrim(p_reason),public.app_actor(),p_valid_to) RETURNING id INTO rid;
  PERFORM public.log_audit_write('permission_deny_create','permission_deny',rid::text,NULL,
    jsonb_build_object('user_id',p_user,'module_key',p_module,'action',p_action,'valid_to',p_valid_to),btrim(p_reason));
  RETURN jsonb_build_object('id',rid);
END $$;
CREATE OR REPLACE FUNCTION public.admin_permission_deny_revoke(p_id uuid,p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE d public.permission_denies%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL OR NOT coalesce(public.app_actor_is_system_admin(),false) THEN
    RAISE EXCEPTION 'Only a System Admin revokes an explicit permission deny.' USING ERRCODE='insufficient_privilege';
  END IF;
  IF p_reason IS NULL OR length(btrim(p_reason))<3 THEN
    RAISE EXCEPTION 'A reason of at least 3 characters is required.' USING ERRCODE='22023';
  END IF;
  SELECT * INTO d FROM public.permission_denies WHERE id=p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'No such explicit deny.' USING ERRCODE='22023'; END IF;
  IF d.valid_to IS NOT NULL AND d.valid_to<=now() THEN
    RAISE EXCEPTION 'This explicit deny has already ended.' USING ERRCODE='22023';
  END IF;
  UPDATE public.permission_denies SET valid_to=now() WHERE id=p_id;
  PERFORM public.log_audit_write('permission_deny_revoke','permission_deny',p_id::text,
    jsonb_build_object('user_id',d.user_id,'module_key',d.module_key,'action',d.action),
    jsonb_build_object('valid_to',now()),btrim(p_reason));
  RETURN jsonb_build_object('id',p_id,'revoked',true);
END $$;

-- Grants (the 9574 pattern): definer-owned, never PUBLIC.
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['app_permission_decision(uuid,text,text)','admin_permission_denies_json()',
    'admin_permission_deny_save(uuid,text,text,text,timestamptz)','admin_permission_deny_revoke(uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
