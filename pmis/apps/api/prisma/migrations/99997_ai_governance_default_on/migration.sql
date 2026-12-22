-- 99997_ai_governance_default_on (ARCH46-32): AI governance is ON by default in the database too.
-- Mirror: db/sql/99997_ai_governance_default_on.sql (byte-identical to the Prisma mirror).
--
-- WHY. The TypeScript defaults (ai-governance.ts) turned governance on, but ai_cfg() still returned
-- every governance section explicitly OFF, and an explicit stored/default value wins over the
-- TypeScript default in normalizeGovernance -- so governance stayed off in fact. This late binding
-- sorts after 9937/9970/9984 (the ai_cfg definers) and 99987, and patches the function bodies in
-- place (the 9941 pattern), so owner, grants and search_path stay exactly as the definers left them.
--   1. ai_cfg(): the governance defaults become the default-on set -- evaluation with human review
--      (blocking on fail stays an admin switch once golden sets exist, so first activation is never
--      locked), registry consulted, versioning, analytics, feedback, observability, knowledge
--      governance (require_sources stays an admin switch so an answer with no records says so),
--      sensitive-local routing (the legacy fallback switch governs while no explicit chain is
--      stored),
--      capability enforcement with human approval (never auto-publish/delete/approve money), and
--      automation in simulate mode.
--   2. admin_set_ai_config(): its shape sentence says on by default, not all off.
--   3. A stored ai.config whose governance section still equals the old off default exactly (never
--      customised; the screen used to save the whole object) moves that section on. A section an
--      admin customised -- including one deliberately switched off with other values changed -- is
--      untouched, and an admin can switch any section off in Settings > AI afterwards.
-- No table, no role, no permission key, no grant change. Idempotent: a second run finds the new
-- defaults already in place and changes nothing.
SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE def text; pair text[];
BEGIN
  def := pg_get_functiondef('public.ai_cfg()'::regprocedure);
  FOREACH pair SLICE 1 IN ARRAY ARRAY[
    ARRAY['"evaluation": {"enabled": false, "min_pass_rate": 0.9, "max_cases": 20, "block_on_fail": false, "gate_on_change": false, "borderline_margin": 0.1, "require_human_review": false, "golden_sets": []}',
          '"evaluation": {"enabled": true, "min_pass_rate": 0.9, "max_cases": 20, "block_on_fail": false, "gate_on_change": true, "borderline_margin": 0.1, "require_human_review": true, "golden_sets": []}'],
    ARRAY['"registry": {"enabled": false,', '"registry": {"enabled": true,'],
    ARRAY['"versioning": {"enabled": false,', '"versioning": {"enabled": true,'],
    ARRAY['"analytics": {"enabled": false,', '"analytics": {"enabled": true,'],
    ARRAY['"feedback": {"enabled": false,', '"feedback": {"enabled": true,'],
    ARRAY['"observability": {"enabled": false,', '"observability": {"enabled": true,'],
    ARRAY['"knowledge": {"enabled": false, "allowed_source_kinds": [], "blocked_source_kinds": [], "require_sources": false, "require_approved_source": false, "block_stale": false,',
          '"knowledge": {"enabled": true, "allowed_source_kinds": [], "blocked_source_kinds": [], "require_sources": false, "require_approved_source": false, "block_stale": true,'],
    ARRAY['"routing": {"enabled": false, "strategy": "configured", "fallback_chain": [],',
          '"routing": {"enabled": true, "strategy": "configured", "fallback_chain": [],'],
    ARRAY['"capabilities": {"enabled": false, "enforced": false,', '"capabilities": {"enabled": true, "enforced": true,'],
    ARRAY['{"enabled": false, "approval": "human",', '{"enabled": true, "approval": "human",'],
    ARRAY['"automation": {"enabled": false, "mode": "simulate",', '"automation": {"enabled": true, "mode": "simulate",']
  ] LOOP
    IF position(pair[1] IN def) = 0 AND position(pair[2] IN def) = 0 THEN
      RAISE EXCEPTION 'ai_cfg governance default anchor missing: %', left(pair[1], 60);
    END IF;
    def := replace(def, pair[1], pair[2]);
  END LOOP;
  EXECUTE def;

  def := pg_get_functiondef('public.admin_set_ai_config(jsonb,text,integer)'::regprocedure);
  def := replace(def, 'each an object with an enabled boolean (all off by default)',
                      'each an object with an enabled boolean (on by default; an admin can switch a section off in Settings > AI)');
  EXECUTE def;
END $$;

-- Stored sections that still equal the old off default exactly move on; customised sections stay.
DO $$
DECLARE
  old_gov jsonb := '{"evaluation": {"enabled": false, "min_pass_rate": 0.9, "max_cases": 20, "block_on_fail": false, "gate_on_change": false, "borderline_margin": 0.1, "require_human_review": false, "golden_sets": []}, "registry": {"enabled": false, "require_approved": false, "approved_models": [], "blocked_models": [], "entries": []}, "versioning": {"enabled": false, "prompt_version": "v1", "agent_version": "v1", "prompt_versions": []}, "analytics": {"enabled": false, "group_by": "feature", "alert_error_rate": 0, "alert_daily_cost": 0, "alert_latency_p95_ms": 0, "alert_min_calls": 1}, "feedback": {"enabled": false, "require_reason_for_negative": true, "min_rating_count": 1, "allow_correction": true, "feed_eval": true, "retention_days": 365}, "observability": {"enabled": false, "sample_rate": 1, "include_prompt_hash": false}, "knowledge": {"enabled": false, "allowed_source_kinds": [], "blocked_source_kinds": [], "require_sources": false, "require_approved_source": false, "block_stale": false, "deindex_on_expiry": true, "citation_freshness": true, "stale_after_days": 90, "sources": []}, "routing": {"enabled": false, "strategy": "configured", "fallback_chain": [], "max_attempts": 2, "sensitive_local_only": true, "rules": []}, "capabilities": {"enabled": false, "enforced": false, "switches": {"qc": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "automation": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "operations_manager": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "contracts": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "meetings": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "images": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "scheduling": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "finance": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "training": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "monitoring": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "writing": {"enabled": false, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}}}, "automation": {"enabled": false, "mode": "simulate", "max_actions_per_hour": 20, "require_approval_high_impact": true, "idempotency_required": true}}'::jsonb;
  new_gov jsonb := '{"evaluation": {"enabled": true, "min_pass_rate": 0.9, "max_cases": 20, "block_on_fail": false, "gate_on_change": true, "borderline_margin": 0.1, "require_human_review": true, "golden_sets": []}, "registry": {"enabled": true, "require_approved": false, "approved_models": [], "blocked_models": [], "entries": []}, "versioning": {"enabled": true, "prompt_version": "v1", "agent_version": "v1", "prompt_versions": []}, "analytics": {"enabled": true, "group_by": "feature", "alert_error_rate": 0, "alert_daily_cost": 0, "alert_latency_p95_ms": 0, "alert_min_calls": 1}, "feedback": {"enabled": true, "require_reason_for_negative": true, "min_rating_count": 1, "allow_correction": true, "feed_eval": true, "retention_days": 365}, "observability": {"enabled": true, "sample_rate": 1, "include_prompt_hash": false}, "knowledge": {"enabled": true, "allowed_source_kinds": [], "blocked_source_kinds": [], "require_sources": false, "require_approved_source": false, "block_stale": true, "deindex_on_expiry": true, "citation_freshness": true, "stale_after_days": 90, "sources": []}, "routing": {"enabled": true, "strategy": "configured", "fallback_chain": [], "max_attempts": 2, "sensitive_local_only": true, "rules": []}, "capabilities": {"enabled": true, "enforced": true, "switches": {"qc": {"enabled": true, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "automation": {"enabled": true, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "operations_manager": {"enabled": true, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "contracts": {"enabled": true, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "meetings": {"enabled": true, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "images": {"enabled": true, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "scheduling": {"enabled": true, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "finance": {"enabled": true, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "training": {"enabled": true, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "monitoring": {"enabled": true, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}, "writing": {"enabled": true, "approval": "human", "allow_auto_publish": false, "allow_delete": false, "allow_financial_approval": false}}}, "automation": {"enabled": true, "mode": "simulate", "max_actions_per_hour": 20, "require_approval_high_impact": true, "idempotency_required": true}}'::jsonb;
  cur jsonb; gov jsonb; k text; moved text[] := '{}';
BEGIN
  SELECT value INTO cur FROM public.settings WHERE key = 'ai.config' FOR UPDATE;
  IF cur IS NULL OR jsonb_typeof(cur -> 'governance') <> 'object' THEN RETURN; END IF;
  gov := cur -> 'governance';
  FOREACH k IN ARRAY ARRAY['evaluation','registry','versioning','analytics','feedback','observability','knowledge','routing','capabilities','automation'] LOOP
    IF gov -> k = old_gov -> k THEN
      gov := jsonb_set(gov, ARRAY[k], new_gov -> k);
      moved := moved || k;
    END IF;
  END LOOP;
  IF array_length(moved, 1) IS NULL THEN RETURN; END IF;
  UPDATE public.settings SET value = jsonb_set(cur, ARRAY['governance'], gov), updated_at = clock_timestamp()
   WHERE key = 'ai.config';
  INSERT INTO public.audit_log (action, entity_type, entity_id, before, after, reason)
  VALUES ('ai_governance_default_on', 'setting', 'ai.config',
          jsonb_build_object('governance', cur -> 'governance'),
          jsonb_build_object('governance', gov, 'sections_moved_on', to_jsonb(moved)),
          'ARCH46-32 (99997): governance on by default; stored sections equal to the old off default moved on, customised sections untouched.');
END $$;
