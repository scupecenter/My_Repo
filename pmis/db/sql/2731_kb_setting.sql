-- 2731_kb_setting: the Knowledge Base switch in Settings (N-135). Setting knowledge_base.settings: {"enabled": false, "help_button": true}.
-- Mirror: db/sql/2731_kb_setting.sql (kept identical to prisma/migrations/2731_kb_setting/migration.sql).
-- Depends on 2730 (kb_enabled() reads this key) and 0072 (settings_guarded_keys()).
-- Decision (Instinct as tech lead): the module is OFF until a System Admin turns it on. `help_button` (default on) shows the "Help" button on a screen that
-- has a published page linked to it; it only matters while the module is on.
-- Same rule as registers.copy_max_sites (1415): every signed-in user reads; a System Admin or an all-regions delegate of settings edit changes it, with a
-- reason and If-Match, audited as kb_settings_update with before and after. The key is guarded against direct writes. No permission, RLS or workflow change.
CREATE OR REPLACE FUNCTION kb_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; en boolean; hb boolean;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'knowledge_base.settings';
  en := coalesce(s.value #>> '{enabled}' = 'true', false);
  hb := coalesce(s.value #>> '{help_button}' <> 'false', true);
  RETURN jsonb_build_object('enabled', en, 'help_button', hb, 'default_enabled', false, 'default_help_button', true,
    'updated_at', s.updated_at, 'updated_by', s.updated_by, 'version', public.settings_etag('knowledge_base.settings'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_kb_settings(p_enabled boolean, p_help_button boolean, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; pre integer;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_enabled IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/enabled', 'required', 'On or off.'))); END IF;
  IF p_help_button IS NULL THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/help_button', 'required', 'On or off.'))); END IF;
  pre := public.settings_etag('knowledge_base.settings');  -- read before the default row is created, so the first change checks the tag the screen was shown (0)
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('knowledge_base.settings', '{"enabled": false, "help_button": true}'::jsonb, 'The Knowledge Base switch and its Help button (2731).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'knowledge_base.settings' FOR UPDATE;
  cur := public.kb_settings_json();
  IF p_version IS NOT NULL AND p_version <> pre THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur ->> 'enabled')::boolean = p_enabled AND (cur ->> 'help_button')::boolean = p_help_button THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Nothing changed.'));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('enabled', p_enabled, 'help_button', p_help_button), updated_by = public.app_actor(), updated_at = clock_timestamp()
  WHERE key = 'knowledge_base.settings';
  res := public.kb_settings_json();
  PERFORM public.log_audit_write('kb_settings_update', 'setting', 'knowledge_base.settings',
    jsonb_build_object('enabled', cur -> 'enabled', 'help_button', cur -> 'help_button', 'updated_at', cur -> 'updated_at', 'updated_by', cur -> 'updated_by'),
    jsonb_build_object('enabled', res -> 'enabled', 'help_button', res -> 'help_button', 'updated_at', res -> 'updated_at', 'updated_by', res -> 'updated_by'), btrim(p_reason));
  RETURN res;
END $$;

DROP TRIGGER IF EXISTS b_settings_kb ON settings;
DROP TRIGGER IF EXISTS b_settings_kb_update ON settings;
DROP TRIGGER IF EXISTS b_settings_kb_delete ON settings;
CREATE TRIGGER b_settings_kb BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'knowledge_base.settings') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_kb_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'knowledge_base.settings' OR NEW.key = 'knowledge_base.settings') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_kb_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'knowledge_base.settings') EXECUTE FUNCTION settings_guarded_keys();

DO $$
DECLARE f record;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname = ANY (ARRAY['kb_settings_json', 'admin_set_kb_settings'])
  LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f.sig);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f.sig);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f.sig);
    END IF;
  END LOOP;
END $$;

-- ---------------------------------------------------------------------------------------------------------------------
-- Knowledge governance for AI sources (platform review point 4), same migration: the lifecycle lives on the article row
-- (owner, approval bound to the exact article version, review and expiry dates, explicit conflicts, revocation), the
-- settings are stored and guarded (knowledge_base.governance, off by default), and the citable list is the indexing and
-- citation gate while the de-index list names every source an indexer must drop. No second source store, no new table:
-- the columns are kept by the data reset with the article. A content edit bumps the article version without touching
-- gov_approved_version, so the approval goes stale until the exact new version is approved again.
-- ---------------------------------------------------------------------------------------------------------------------
ALTER TABLE public.kb_articles
  ADD COLUMN IF NOT EXISTS gov_owner_id uuid REFERENCES public.users (id),
  ADD COLUMN IF NOT EXISTS gov_approved_by uuid REFERENCES public.users (id),
  ADD COLUMN IF NOT EXISTS gov_approved_at timestamptz,
  ADD COLUMN IF NOT EXISTS gov_approved_version integer,
  ADD COLUMN IF NOT EXISTS gov_review_at timestamptz,
  ADD COLUMN IF NOT EXISTS gov_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS gov_conflicts uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN IF NOT EXISTS gov_revoked_at timestamptz,
  ADD COLUMN IF NOT EXISTS gov_revoked_by uuid REFERENCES public.users (id);
ALTER TABLE public.kb_article_revisions DROP CONSTRAINT IF EXISTS kb_article_revisions_action_check;
ALTER TABLE public.kb_article_revisions ADD CONSTRAINT kb_article_revisions_action_check
  CHECK (action IN ('create', 'edit', 'publish', 'unpublish', 'archive', 'restore', 'attach', 'detach', 'governance'));

CREATE OR REPLACE FUNCTION kb_governance_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; v jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'knowledge_base.governance';
  v := coalesce(s.value, '{}'::jsonb);
  RETURN jsonb_build_object(
    'enabled', coalesce(v #>> '{enabled}' = 'true', false),
    'stale_after_days', coalesce((v ->> 'stale_after_days')::int, 180),
    'expiry_warning_days', coalesce((v ->> 'expiry_warning_days')::int, 30),
    'require_owner', coalesce(v #>> '{require_owner}' <> 'false', true),
    'require_approval', coalesce(v #>> '{require_approval}' <> 'false', true),
    'block_expired_citation', coalesce(v #>> '{block_expired_citation}' <> 'false', true),
    'block_conflicted_citation', coalesce(v #>> '{block_conflicted_citation}' <> 'false', true),
    'block_stale_citation', coalesce(v #>> '{block_stale_citation}' = 'true', false),
    'labels', jsonb_build_object('en', 'Knowledge governance', 'ar', 'حوكمة مصادر المعرفة'),
    'updated_at', s.updated_at, 'updated_by', s.updated_by,
    'version', public.settings_etag('knowledge_base.governance'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_kb_governance_settings(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; pre integer; k text; errs jsonb := '[]'::jsonb;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(p_body) IS DISTINCT FROM 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('', 'invalid', 'The body must be an object.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_body) LOOP
    IF k NOT IN ('enabled', 'stale_after_days', 'expiry_warning_days', 'require_owner', 'require_approval',
                 'block_expired_citation', 'block_conflicted_citation', 'block_stale_citation') THEN
      errs := errs || public.reg_err_item('/' || k, 'unknown_field', 'This field is not a governance setting.');
    END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['enabled', 'require_owner', 'require_approval', 'block_expired_citation', 'block_conflicted_citation', 'block_stale_citation'] LOOP
    IF NOT (p_body ? k) OR jsonb_typeof(p_body -> k) <> 'boolean' THEN
      errs := errs || public.reg_err_item('/' || k, 'invalid', 'On or off.');
    END IF;
  END LOOP;
  IF NOT (p_body ? 'stale_after_days') OR jsonb_typeof(p_body -> 'stale_after_days') <> 'number'
     OR (p_body ->> 'stale_after_days')::numeric <> floor((p_body ->> 'stale_after_days')::numeric)
     OR (p_body ->> 'stale_after_days')::int NOT BETWEEN 1 AND 3650 THEN
    errs := errs || public.reg_err_item('/stale_after_days', 'invalid', 'Whole days, 1 to 3650.');
  END IF;
  IF NOT (p_body ? 'expiry_warning_days') OR jsonb_typeof(p_body -> 'expiry_warning_days') <> 'number'
     OR (p_body ->> 'expiry_warning_days')::numeric <> floor((p_body ->> 'expiry_warning_days')::numeric)
     OR (p_body ->> 'expiry_warning_days')::int NOT BETWEEN 0 AND 365 THEN
    errs := errs || public.reg_err_item('/expiry_warning_days', 'invalid', 'Whole days, 0 to 365.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs));
  END IF;
  pre := public.settings_etag('knowledge_base.governance');
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('knowledge_base.governance',
          '{"enabled": false, "stale_after_days": 180, "expiry_warning_days": 30, "require_owner": true, "require_approval": true, "block_expired_citation": true, "block_conflicted_citation": true, "block_stale_citation": false}'::jsonb,
          'Knowledge governance for AI sources (2731).', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'knowledge_base.governance' FOR UPDATE;
  cur := public.kb_governance_settings_json();
  IF p_version IS NOT NULL AND p_version <> pre THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur - 'labels' - 'updated_at' - 'updated_by' - 'version' - 'can_edit') = p_body THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Nothing changed.'));
  END IF;
  UPDATE public.settings SET value = p_body, updated_by = public.app_actor(), updated_at = clock_timestamp()
  WHERE key = 'knowledge_base.governance';
  res := public.kb_governance_settings_json();
  PERFORM public.log_audit_write('kb_governance_settings_update', 'setting', 'knowledge_base.governance',
    cur - 'labels' - 'version' - 'can_edit', res - 'labels' - 'version' - 'can_edit', btrim(p_reason));
  RETURN res;
END $$;

-- One article verdict from the stored settings: unpublished, revoked, owner, approval (bound to the exact version),
-- review overdue, expired, conflicted, stale, expiring, fresh. Citation carries slug, exact version and freshness.
CREATE OR REPLACE FUNCTION kb_governance_verdict(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a public.kb_articles%ROWTYPE; cfg jsonb; st text; reasons jsonb := '[]'::jsonb; blocked boolean; allowed boolean;
        age integer; dte integer;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO a FROM public.kb_articles WHERE id = p_id;
  IF NOT FOUND OR NOT public.kb_can_read(a.status, a.roles) THEN PERFORM public.wf_err('not_found'); END IF;
  cfg := public.kb_governance_settings_json();
  age := greatest(0, floor(extract(epoch FROM (now() - a.updated_at)) / 86400)::int);
  dte := CASE WHEN a.gov_expires_at IS NULL THEN NULL ELSE floor(extract(epoch FROM (a.gov_expires_at - now())) / 86400)::int END;
  IF a.status <> 'published' THEN st := 'unpublished'; reasons := reasons || '"not_published"'::jsonb;
  ELSIF a.gov_revoked_at IS NOT NULL THEN st := 'revoked'; reasons := reasons || '"source_revoked"'::jsonb;
  ELSIF (cfg ->> 'require_owner')::boolean AND a.gov_owner_id IS NULL THEN st := 'no_owner'; reasons := reasons || '"owner_required"'::jsonb;
  ELSIF (cfg ->> 'require_approval')::boolean AND (a.gov_approved_by IS NULL OR a.gov_approved_at IS NULL) THEN
    st := 'unapproved'; reasons := reasons || '"approval_required"'::jsonb;
  ELSIF (cfg ->> 'require_approval')::boolean AND a.gov_approved_version IS DISTINCT FROM a.version THEN
    st := 'unapproved'; reasons := reasons || '"approval_stale"'::jsonb;
  ELSIF a.gov_review_at IS NOT NULL AND a.gov_review_at < now() THEN st := 'review_due'; reasons := reasons || '"review_overdue"'::jsonb;
  ELSIF dte IS NOT NULL AND dte < 0 THEN st := 'expired'; reasons := reasons || '"source_expired"'::jsonb;
  ELSIF cardinality(a.gov_conflicts) > 0 THEN st := 'conflicted'; reasons := reasons || '"source_conflict"'::jsonb;
  ELSIF age > (cfg ->> 'stale_after_days')::int THEN st := 'stale'; reasons := reasons || '"source_stale"'::jsonb;
  ELSIF dte IS NOT NULL AND dte <= (cfg ->> 'expiry_warning_days')::int THEN st := 'expiring'; reasons := reasons || '"expiry_near"'::jsonb;
  ELSE st := 'fresh'; END IF;
  blocked := st IN ('no_owner', 'unapproved', 'revoked', 'unpublished')
    OR (st = 'expired' AND (cfg ->> 'block_expired_citation')::boolean)
    OR (st = 'conflicted' AND (cfg ->> 'block_conflicted_citation')::boolean)
    OR (st = 'stale' AND (cfg ->> 'block_stale_citation')::boolean);
  allowed := (cfg ->> 'enabled')::boolean AND public.kb_enabled() AND NOT blocked;
  RETURN jsonb_build_object(
    'id', a.id, 'slug', a.slug, 'title_en', a.title_en, 'title_ar', a.title_ar, 'article_status', a.status,
    'status', st, 'citation_allowed', allowed, 'age_days', age, 'days_to_expiry', dte, 'reasons', reasons,
    'owner_id', a.gov_owner_id, 'approved_by', a.gov_approved_by, 'approved_at', a.gov_approved_at,
    'approved_version', a.gov_approved_version, 'version', a.version,
    'review_at', a.gov_review_at, 'expires_at', a.gov_expires_at,
    'conflicts_with', to_jsonb(a.gov_conflicts), 'revoked_at', a.gov_revoked_at, 'updated_at', a.updated_at,
    'citation', CASE WHEN allowed THEN jsonb_build_object('id', a.id, 'slug', a.slug, 'version', a.version,
      'updated_at', a.updated_at, 'age_days', age, 'freshness', st, 'expires_at', a.gov_expires_at) ELSE NULL END);
END $$;

-- The lifecycle door (editors only, reason, If-Match, revision and audit). approve binds the approval to the new exact
-- version and needs an owner other than the approver; an owner change clears the approval; revoke de-indexes at once.
CREATE OR REPLACE FUNCTION kb_governance_set(p_id uuid, p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a public.kb_articles%ROWTYPE; before jsonb; k text; errs jsonb := '[]'::jsonb;
        new_owner uuid; new_review timestamptz; new_expires timestamptz; new_conflicts uuid[]; act text;
BEGIN
  PERFORM public.calc_require_admin('document_types', true);
  PERFORM public.calc_require_reason(p_reason);
  IF jsonb_typeof(p_body) IS DISTINCT FROM 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('', 'invalid', 'The body must be an object.')));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_body) LOOP
    IF k NOT IN ('owner_id', 'review_at', 'expires_at', 'conflicts_with', 'action') THEN
      errs := errs || public.reg_err_item('/' || k, 'unknown_field', 'This field is not part of governance.');
    END IF;
  END LOOP;
  SELECT * INTO a FROM public.kb_articles WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_version IS NOT NULL AND p_version <> a.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  new_owner := CASE WHEN p_body ? 'owner_id' THEN nullif(p_body ->> 'owner_id', '')::uuid ELSE a.gov_owner_id END;
  new_review := CASE WHEN p_body ? 'review_at' THEN nullif(p_body ->> 'review_at', '')::timestamptz ELSE a.gov_review_at END;
  new_expires := CASE WHEN p_body ? 'expires_at' THEN nullif(p_body ->> 'expires_at', '')::timestamptz ELSE a.gov_expires_at END;
  IF p_body ? 'conflicts_with' THEN
    IF jsonb_typeof(p_body -> 'conflicts_with') <> 'array' OR jsonb_array_length(p_body -> 'conflicts_with') > 50 THEN
      errs := errs || public.reg_err_item('/conflicts_with', 'invalid', 'At most 50 article ids.');
      new_conflicts := a.gov_conflicts;
    ELSE
      SELECT coalesce(array_agg(DISTINCT x::uuid), ARRAY[]::uuid[]) INTO new_conflicts
      FROM jsonb_array_elements_text(p_body -> 'conflicts_with') x;
    END IF;
  ELSE new_conflicts := a.gov_conflicts; END IF;
  act := nullif(p_body ->> 'action', '');
  IF act IS NOT NULL AND act NOT IN ('approve', 'revoke', 'restore') THEN
    errs := errs || public.reg_err_item('/action', 'invalid', 'approve, revoke or restore.');
  END IF;
  IF new_owner IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users WHERE id = new_owner) THEN
    errs := errs || public.reg_err_item('/owner_id', 'unknown_user', 'No user has this id.');
  END IF;
  IF new_review IS NOT NULL AND new_expires IS NOT NULL AND new_review > new_expires THEN
    errs := errs || public.reg_err_item('/review_at', 'invalid', 'Review is not after expiry.');
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(new_conflicts) c WHERE c = a.id OR NOT EXISTS (SELECT 1 FROM public.kb_articles x WHERE x.id = c)) THEN
    errs := errs || public.reg_err_item('/conflicts_with', 'unknown_article', 'Every conflict is another existing page.');
  END IF;
  IF act = 'approve' AND new_owner IS NULL THEN
    errs := errs || public.reg_err_item('/owner_id', 'required', 'Approval needs an owner first.');
  END IF;
  IF act = 'approve' AND a.status <> 'published' THEN
    errs := errs || public.reg_err_item('/action', 'invalid_transition', 'Publish first; approval binds to the published version.');
  END IF;
  IF act = 'approve' AND new_owner = public.app_actor() THEN
    errs := errs || public.reg_err_item('/owner_id', 'self_approval', 'The approver is not the owner.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs));
  END IF;
  before := public.kb_governance_verdict(a.id);
  UPDATE public.kb_articles SET
    gov_owner_id = new_owner, gov_review_at = new_review, gov_expires_at = new_expires, gov_conflicts = new_conflicts,
    gov_approved_by = CASE WHEN act = 'approve' THEN public.app_actor()
                           WHEN new_owner IS DISTINCT FROM a.gov_owner_id THEN NULL ELSE gov_approved_by END,
    gov_approved_at = CASE WHEN act = 'approve' THEN clock_timestamp()
                           WHEN new_owner IS DISTINCT FROM a.gov_owner_id THEN NULL ELSE gov_approved_at END,
    gov_approved_version = CASE WHEN act = 'approve' THEN version + 1
                                WHEN new_owner IS DISTINCT FROM a.gov_owner_id THEN NULL
                                WHEN gov_approved_by IS NOT NULL THEN version + 1 ELSE gov_approved_version END,
    gov_revoked_at = CASE WHEN act = 'revoke' THEN clock_timestamp() WHEN act = 'restore' THEN NULL ELSE gov_revoked_at END,
    gov_revoked_by = CASE WHEN act = 'revoke' THEN public.app_actor() WHEN act = 'restore' THEN NULL ELSE gov_revoked_by END,
    version = version + 1, updated_by = public.app_actor(), updated_at = clock_timestamp()
  WHERE id = a.id;
  PERFORM public.kb_revise(a.id, 'governance', p_reason);
  PERFORM public.log_audit_write('kb_governance_update', 'kb_article', a.id::text, before,
    public.kb_governance_verdict(a.id), btrim(p_reason));
  RETURN public.kb_get(a.id) || jsonb_build_object('governance', public.kb_governance_verdict(a.id));
END $$;

-- The indexing and citation gate: published, readable by the caller, governance-approved sources only.
CREATE OR REPLACE FUNCTION kb_governance_citable() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE items jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT coalesce(jsonb_agg(v ORDER BY v ->> 'slug'), '[]'::jsonb) INTO items
  FROM (SELECT public.kb_governance_verdict(a.id) AS v FROM public.kb_articles a
        WHERE a.status = 'published' AND public.kb_can_read(a.status, a.roles)) q
  WHERE (v ->> 'citation_allowed')::boolean;
  RETURN jsonb_build_object('enabled', (public.kb_governance_settings_json() ->> 'enabled')::boolean AND public.kb_enabled(),
    'items', items, 'citable_ids', coalesce((SELECT jsonb_agg(x -> 'id') FROM jsonb_array_elements(items) x), '[]'::jsonb));
END $$;

-- Every source an indexer must drop, with the reason (editors only: it names drafts and revoked pages too).
CREATE OR REPLACE FUNCTION kb_governance_deindex() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE items jsonb;
BEGIN
  PERFORM public.calc_require_admin('document_types', true);
  SELECT coalesce(jsonb_agg(v ORDER BY v ->> 'slug'), '[]'::jsonb) INTO items
  FROM (SELECT public.kb_governance_verdict(a.id) AS v FROM public.kb_articles a) q
  WHERE NOT (v ->> 'citation_allowed')::boolean;
  RETURN jsonb_build_object('enabled', (public.kb_governance_settings_json() ->> 'enabled')::boolean AND public.kb_enabled(),
    'items', items, 'deindex_ids', coalesce((SELECT jsonb_agg(x -> 'id') FROM jsonb_array_elements(items) x), '[]'::jsonb));
END $$;

-- Verdicts of the published pages the caller may read, from the stored settings only.
CREATE OR REPLACE FUNCTION kb_governance_evaluate() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE items jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT coalesce(jsonb_agg(v ORDER BY v ->> 'slug'), '[]'::jsonb) INTO items
  FROM (SELECT public.kb_governance_verdict(a.id) AS v FROM public.kb_articles a
        WHERE a.status = 'published' AND public.kb_can_read(a.status, a.roles)) q;
  RETURN jsonb_build_object('enabled', (public.kb_governance_settings_json() ->> 'enabled')::boolean AND public.kb_enabled(),
    'settings', public.kb_governance_settings_json(), 'verdicts', items,
    'citable_ids', coalesce((SELECT jsonb_agg(x -> 'id') FROM jsonb_array_elements(items) x WHERE (x ->> 'citation_allowed')::boolean), '[]'::jsonb),
    'deindex_ids', coalesce((SELECT jsonb_agg(x -> 'id') FROM jsonb_array_elements(items) x WHERE NOT (x ->> 'citation_allowed')::boolean), '[]'::jsonb));
END $$;

DROP TRIGGER IF EXISTS b_settings_kb_gov ON settings;
DROP TRIGGER IF EXISTS b_settings_kb_gov_update ON settings;
DROP TRIGGER IF EXISTS b_settings_kb_gov_delete ON settings;
CREATE TRIGGER b_settings_kb_gov BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'knowledge_base.governance') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_kb_gov_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'knowledge_base.governance' OR NEW.key = 'knowledge_base.governance') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_kb_gov_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'knowledge_base.governance') EXECUTE FUNCTION settings_guarded_keys();

DO $$
DECLARE f record;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.proname = ANY (ARRAY['kb_governance_settings_json', 'admin_set_kb_governance_settings',
             'kb_governance_verdict', 'kb_governance_set', 'kb_governance_citable', 'kb_governance_deindex', 'kb_governance_evaluate'])
  LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f.sig);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f.sig);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f.sig);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f.sig);
    END IF;
  END LOOP;
END $$;
