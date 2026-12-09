-- 4099_task_block_links: LNK-S4 opt-in blocking rules (contract 0.15.4099). Additive. Off by default: no row, no change.
-- Mirror: db/sql/4099_task_block_links.sql (kept identical to prisma/migrations/4099_task_block_links/migration.sql).
--
-- Choice: blockedBy already lists the pending register records of the task's site as information only (LNK-S4). Which register should count as a reason for which
-- task is a product choice, so it is an explicit, admin-made, per-pair rule that starts off:
--   1. task_block_links (register_key, task_code, enabled default false): RLS (seeding writes only), owner pmis_definer, KEEP in data_reset_plan().
--   2. task_block_links_json() (admin.settings read) and task_block_link_save(id, register, task_code, enabled, reason) (admin.settings, reason, audit).
-- The rule only shapes the answer of GET /tasks/{id}/blocked-by (an extra reason when the register has pending records on the site). It locks no task, frees no
-- task and stops no approval. No role, policy or permission key. At most 100 rules.

CREATE TABLE IF NOT EXISTS task_block_links (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  register_key  text NOT NULL REFERENCES register_definitions (register_key) ON DELETE CASCADE ON UPDATE CASCADE,
  task_code     text NOT NULL CHECK (task_code ~ '^[A-Za-z0-9_.-]{1,40}$'),
  enabled       boolean NOT NULL DEFAULT false,
  rev           integer NOT NULL DEFAULT 1,
  created_by    uuid REFERENCES users(id),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now(),
  UNIQUE (register_key, task_code)
);
ALTER TABLE task_block_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE task_block_links FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'task_block_links' AND policyname = 'rls_seed_write') THEN
    CREATE POLICY rls_seed_write ON task_block_links FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
  END IF;
END $$;

CREATE OR REPLACE FUNCTION task_block_links_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  RETURN jsonb_build_object(
    'rules', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'register_key', t.register_key, 'register_name_en', d.name_en, 'register_name_ar', d.name_ar,
                'task_code', t.task_code, 'task_name_en', (SELECT x.name_en FROM public.task_definitions x WHERE x.code = t.task_code ORDER BY x.version DESC LIMIT 1),
                'enabled', t.enabled, 'rev', t.rev) ORDER BY t.register_key, t.task_code), '[]'::jsonb)
                FROM public.task_block_links t JOIN public.register_definitions d ON d.register_key = t.register_key),
    'registers', (SELECT coalesce(jsonb_agg(DISTINCT x ORDER BY x), '[]'::jsonb) FROM public.register_link_pairs() p, LATERAL unnest(ARRAY[p.register_key, p.target_register]) x));
END $$;

CREATE OR REPLACE FUNCTION task_block_link_save(p_id uuid, p_register text, p_task_code text, p_enabled boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE t public.task_block_links%ROWTYPE; before jsonb; after jsonb; errs jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF length(btrim(coalesce(p_reason, ''))) < 3 THEN errs := errs || jsonb_build_object('path', '/reason', 'code', 'required', 'message', 'A reason of at least 3 characters.'); END IF;
  IF p_id IS NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.register_link_pairs() p WHERE p_register IN (p.register_key, p.target_register)) THEN
      errs := errs || jsonb_build_object('path', '/register_key', 'code', 'invalid', 'message', 'A register that takes part in a declared link.');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.task_definitions d WHERE d.code = p_task_code) THEN
      errs := errs || jsonb_build_object('path', '/task_code', 'code', 'invalid', 'message', 'A task code of the task catalogue.');
    END IF;
    IF (SELECT count(*) FROM public.task_block_links) >= 100 THEN
      errs := errs || jsonb_build_object('path', '/', 'code', 'limit', 'message', 'At most 100 rules.');
    END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  IF p_id IS NULL THEN
    INSERT INTO public.task_block_links (register_key, task_code, enabled, created_by) VALUES (p_register, p_task_code, coalesce(p_enabled, false), public.app_actor())
    ON CONFLICT (register_key, task_code) DO NOTHING RETURNING * INTO t;
    IF NOT FOUND THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/', 'code', 'duplicate', 'message', 'This rule exists already.')))); END IF;
    SELECT to_jsonb(x) - 'created_at' - 'updated_at' INTO after FROM public.task_block_links x WHERE x.id = t.id;
    PERFORM public.log_audit_write('task_block_link_create', 'task_block_link', t.id::text, NULL, after, btrim(p_reason));
  ELSE
    SELECT to_jsonb(x) - 'created_at' - 'updated_at' INTO before FROM public.task_block_links x WHERE x.id = p_id;
    IF before IS NULL THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'There is no such rule.')); END IF;
    UPDATE public.task_block_links x SET enabled = coalesce(p_enabled, x.enabled), rev = x.rev + 1, updated_at = now() WHERE x.id = p_id RETURNING * INTO t;
    SELECT to_jsonb(x) - 'created_at' - 'updated_at' INTO after FROM public.task_block_links x WHERE x.id = p_id;
    PERFORM public.log_audit_write('task_block_link_update', 'task_block_link', p_id::text, before, after, btrim(p_reason));
  END IF;
  RETURN jsonb_build_object('id', t.id);
END $$;

-- data reset (0152): the rules are configuration (KEEP). data_reset_plan() is patched in place and idempotently.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''task_block_links''' IN def) = 0 THEN
    IF position('''link_triggers''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''link_triggers''', '''link_triggers'', ''task_block_links''');
    EXECUTE def;
  END IF;
END $$;

GRANT SELECT, UPDATE ON public.task_block_links TO pmis_reset_owner;
ALTER TABLE public.task_block_links OWNER TO pmis_definer;
REVOKE ALL ON public.task_block_links FROM PUBLIC;
GRANT SELECT ON public.task_definitions, public.register_definitions TO pmis_definer;
GRANT INSERT ON public.audit_log TO pmis_definer;
DO $$
BEGIN
  ALTER FUNCTION task_block_links_json() OWNER TO pmis_definer;
  ALTER FUNCTION task_block_link_save(uuid, text, text, boolean, text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION task_block_links_json(), task_block_link_save(uuid, text, text, boolean, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION task_block_links_json(), task_block_link_save(uuid, text, text, boolean, text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION task_block_links_json(), task_block_link_save(uuid, text, text, boolean, text) TO pmis_app;
  END IF;
END $$;
