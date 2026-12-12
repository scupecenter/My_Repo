-- 9398_github_webhook_writers_gate (audit finding on #3102, 4263_github_inbound): the four webhook writers check their caller.
--
-- WHY. github_event_seen, github_event_mark, github_link_upsert and github_link_ci are SECURITY DEFINER writers on the closed tables
-- github_events and github_links. They are executable by the application role (the webhook is public: no session, so no actor to check),
-- and nothing in them tied a call to a verified webhook. SQL running as the application role (an injection, a bug) could write any
-- delivery or PR link, including a link to a task or record, without the webhook signature ever being checked.
--
-- WHAT THIS CHANGES. A real webhook delivery works as before.
--   1. github_require_webhook(): refuses (42501) unless the transaction's verified context names the job 'github_webhook'
--      (the HMAC-signed context of app_begin read as app_ctx() ->> 'job', see 0069; a plain app.job_name setting never stands in, not even in a legacy session). The signing key is held by the API process only, so the
--      application role cannot make that context by itself, the same protection as every other signed job context.
--   2. The four writers call it first. The API opens that context only after the HMAC of the delivery has been verified against the
--      repository secret (github.service.ts).
--   3. REVOKE EXECUTE from the application role was not possible: the webhook runs as the application role and calls these functions.
--   4. The secret read before the signature check is closed by 9399; the admin doors are unchanged.
-- 4263 is not edited (other branches carry it); function owners and grants stay as they are.
-- Mirror: db/sql/9398_github_webhook_writers_gate.sql (kept identical to prisma/migrations/9398_github_webhook_writers_gate/migration.sql).

CREATE OR REPLACE FUNCTION github_require_webhook() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx() ->> 'job' IS DISTINCT FROM 'github_webhook' THEN
    RAISE EXCEPTION 'github webhook writer: a verified webhook context is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
END;
$$;

DO $$
DECLARE o name;
BEGIN
  SELECT pg_get_userbyid(proowner) INTO o FROM pg_proc WHERE oid = 'public.github_event_seen(text, uuid, text, text, integer)'::regprocedure;
  EXECUTE format('ALTER FUNCTION github_require_webhook() OWNER TO %I', o);
  REVOKE ALL ON FUNCTION github_require_webhook() FROM PUBLIC;
  EXECUTE format('GRANT EXECUTE ON FUNCTION github_require_webhook() TO %I', o);
END $$;

CREATE OR REPLACE FUNCTION github_event_seen(p_delivery_id text, p_repo_id uuid, p_event text, p_action text, p_pr_number integer)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_id uuid;
BEGIN
  PERFORM public.github_require_webhook();
  INSERT INTO github_events (delivery_id, repo_id, event, action, pr_number)
  VALUES (p_delivery_id, p_repo_id, p_event, p_action, p_pr_number)
  ON CONFLICT (delivery_id) DO NOTHING RETURNING id INTO v_id;
  IF v_id IS NOT NULL THEN RETURN false; END IF;
  RETURN COALESCE((SELECT processed FROM github_events WHERE delivery_id = p_delivery_id), false);
END;
$$;

CREATE OR REPLACE FUNCTION github_event_mark(p_delivery_id text, p_processed boolean, p_note text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.github_require_webhook();
  UPDATE github_events SET processed = p_processed, note = p_note WHERE delivery_id = p_delivery_id;
END;
$$;

CREATE OR REPLACE FUNCTION github_link_ci(p_repo_id uuid, p_pr_number integer, p_ci_status text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  v_row github_links;
BEGIN
  PERFORM public.github_require_webhook();
  IF p_ci_status NOT IN ('pending', 'success', 'failure', 'unknown') THEN
    RAISE EXCEPTION 'wf:validation_failed:{"errors":[{"path":"/ci_status","code":"invalid","message":"The CI status is not one of pending, success, failure, unknown."}]}';
  END IF;
  UPDATE github_links SET ci_status = p_ci_status, last_seen_at = now()
  WHERE repo_id = p_repo_id AND pr_number = p_pr_number RETURNING * INTO v_row;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN github_link_json(v_row);
END;
$$;

-- github_link_upsert keeps its body (4263): the gate is inserted as its first statement from the stored definition.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.github_link_upsert(jsonb)'::regprocedure);
  IF position('github_require_webhook' IN def) = 0 THEN
    IF position(E'\nBEGIN\n' IN def) = 0 THEN RAISE EXCEPTION 'github_link_upsert(jsonb) has no BEGIN to patch'; END IF;
    EXECUTE replace(def, E'\nBEGIN\n', E'\nBEGIN\n  PERFORM public.github_require_webhook();\n');
  END IF;
  IF position('github_require_webhook' IN pg_get_functiondef('public.github_link_upsert(jsonb)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION 'github_link_upsert(jsonb) was not gated';
  END IF;
END $$;
