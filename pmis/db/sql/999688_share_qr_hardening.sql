-- 999688_share_qr_hardening: two merged-code security fixes, no new surface,
-- no new setting, nothing switched on. Mirror: db/sql/999688_share_qr_hardening.sql
-- (byte-identical). Additive and safe to repeat; both functions are replaced
-- in place (CREATE OR REPLACE keeps owner and grants), so no grant changes.
--
-- 1. Public share links (999686): the rate limit keyed on IP alone and
--    replaced the whole rate_state on every peek, so rotating IP reset the
--    counter. share_link_public_check now keeps a composite link+IP window
--    plus a whole-link window (10x the per-IP limit) in rate_state v2,
--    preserves and prunes every IP window, folds the legacy flat state into
--    v2 on first use, and bounds the stored state (newest entries, at most
--    256 IP windows). Per-IP semantics and every other status/audit are
--    unchanged. (Snapshot allowlist + passcode minimum are API-side:
--    share-snapshot.ts / dashboard-shares.service.ts.)
--
-- 2. QR labels (999685): a record assigned to an external party required the
--    module edit right as a substitute because no user-to-party link existed.
--    The contractors portal is merged (12730: external_portal_members +
--    portal_member_gate), so qr_actor_can now proves the party identity
--    itself and the edit substitute is removed:
--      * a portal-bound account resolving (view) a party-assigned record must
--        pass portal_member_gate(actor, assigned_party) — portal on, active
--        member of THAT party, party active, company not suspended — and, when
--        an external identity row exists for the account, it must be active
--        and bound to the same party. That proof replaces the module-view /
--        project-membership checks a contractor account does not hold; the
--        resolve door still requires the matching project_id.
--      * a portal-bound account of another party (or suspended, or with the
--        portal off) is refused even if it holds the module edit right.
--      * edit actions (ensure/rotate/revoke/scans) still require the module
--        edit right and project membership for everyone; party membership
--        alone never grants them, and a cross-party portal account is refused.
--      * an internal (non-portal) account keeps the module right for the
--        action plus project membership; view of an assigned record no
--        longer needs edit.
--    QR labels and the portal both stay OFF by default; an external scan of
--    an assigned record now needs both enabled (fail closed).
--
-- 999688 verified free on main 6df6e42dfe4a (tree, re-read 2026-12-26) and in
-- docs/reference/migration-reservations.md, and absent from the nearest open
-- carriers (#4498/#4497/#4500/#4476 file lists); sorts after
-- 999685/999686/999687 and before 999691, the 9997 policy sweep and the 9998
-- definer patch, and after 12730 (portal_member_gate /
-- external_portal_members) in lexicographic order. The merge-gate collision
-- check over all open carriers still runs at merge; renumber on union if
-- 999688 is taken there.

SELECT set_config('app.region_ids', '*', true);

-- 1. Public share rate limit: composite link+IP + whole-link windows --------
CREATE OR REPLACE FUNCTION public.share_link_public_check(
  p_token_hash text, p_ip_masked text, p_ip_hash text, p_user_agent text, p_expect jsonb, p_count_view boolean)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.share_links_cfg();
  r public.dashboard_share_links%ROWTYPE;
  now_ts timestamptz := clock_timestamp();
  state jsonb; ips jsonb; link_arr jsonb; ip_arr jsonb;
  hits_ip integer; hits_link integer; total_limit integer;
  ip_key text := coalesce(nullif(p_ip_hash, ''), 'unknown');
  epoch_now bigint := extract(epoch FROM now_ts)::bigint;
  creator_ok boolean;
  refuse text; status text;
BEGIN
  -- grant-gate: token hash match is the credential; every refusal is audited and no snapshot leaves on refusal
  IF p_token_hash IS NULL OR p_token_hash !~ '^[0-9a-f]{64}$' THEN
    RETURN jsonb_build_object('status', 'not_found');
  END IF;
  SELECT * INTO r FROM public.dashboard_share_links WHERE token_hash = p_token_hash FOR UPDATE;
  IF NOT FOUND OR NOT r.is_public THEN RETURN jsonb_build_object('status', 'not_found'); END IF;

  -- Rate limit (999688): composite link+IP window AND a whole-link window,
  -- both kept on the link row as rate_state v2 {"v":2,"link":[...],"ips":{hash:[...]}}
  -- (only IP hashes are stored). The 999686 shape replaced rate_state with the
  -- single current IP, so rotating IP reset the counter and erased every
  -- other IP's window; here every IP window is preserved and pruned, and the
  -- link window (10x the per-IP limit, so a legitimately shared link keeps
  -- working for several viewers) caps rotation: changing IP alone can never
  -- reset the limit. A legacy flat {hash:[...]} state is folded into v2 on
  -- first use (its windows union into the link window). Counted once per HTTP
  -- request, on the peek call: the count-view call of the same request must
  -- not append again (a limit of 1 would refuse the first open), while a
  -- wrong-passcode attempt still counts because it ends at the peek.
  IF NOT p_count_view THEN
  total_limit := r.rate_limit_per_min * 10;
  state := coalesce(r.rate_state, '{}'::jsonb);
  IF jsonb_typeof(state -> 'ips') = 'object' AND jsonb_typeof(state -> 'link') = 'array' THEN
    ips := state -> 'ips';
    link_arr := state -> 'link';
  ELSE
    ips := state;
    SELECT coalesce(jsonb_agg(x), '[]'::jsonb) INTO link_arr
      FROM (SELECT jsonb_array_elements(e.v) AS x
              FROM jsonb_each(state) AS e(k, v)
             WHERE jsonb_typeof(e.v) = 'array') s;
  END IF;
  SELECT coalesce(jsonb_agg(x ORDER BY (x::text)::bigint), '[]'::jsonb) INTO link_arr
    FROM jsonb_array_elements(link_arr) x
   WHERE jsonb_typeof(x) = 'number' AND (x::text)::bigint > epoch_now - 60;
  SELECT coalesce(jsonb_object_agg(k, kept), '{}'::jsonb) INTO ips
    FROM (SELECT e.k,
                 (SELECT coalesce(jsonb_agg(x ORDER BY (x::text)::bigint), '[]'::jsonb)
                    FROM jsonb_array_elements(e.v) x
                   WHERE jsonb_typeof(x) = 'number' AND (x::text)::bigint > epoch_now - 60) AS kept
            FROM jsonb_each(ips) AS e(k, v)
           WHERE jsonb_typeof(e.v) = 'array') s
   WHERE jsonb_array_length(s.kept) > 0;
  ip_arr := coalesce(ips -> ip_key, '[]'::jsonb);
  hits_ip := jsonb_array_length(ip_arr);
  hits_link := jsonb_array_length(link_arr);
  ip_arr := ip_arr || to_jsonb(epoch_now);
  link_arr := link_arr || to_jsonb(epoch_now);
  -- Bound the stored state under hammering: keep only the newest entries the
  -- limits can still distinguish, and at most 256 IP windows (current IP and
  -- the most recently active others; the link window is never trimmed away).
  IF jsonb_array_length(ip_arr) > r.rate_limit_per_min THEN
    SELECT jsonb_agg(x ORDER BY ord) INTO ip_arr
      FROM (SELECT x, ord FROM jsonb_array_elements(ip_arr) WITH ORDINALITY AS t(x, ord)
             ORDER BY ord DESC LIMIT r.rate_limit_per_min) s;
  END IF;
  IF jsonb_array_length(link_arr) > total_limit THEN
    SELECT jsonb_agg(x ORDER BY ord) INTO link_arr
      FROM (SELECT x, ord FROM jsonb_array_elements(link_arr) WITH ORDINALITY AS t(x, ord)
             ORDER BY ord DESC LIMIT total_limit) s;
  END IF;
  ips := jsonb_set(ips, ARRAY[ip_key], ip_arr, true);
  IF (SELECT count(*) FROM jsonb_object_keys(ips)) > 256 THEN
    SELECT coalesce(jsonb_object_agg(k, v), '{}'::jsonb) INTO ips
      FROM (SELECT k, v FROM jsonb_each(ips) AS e(k, v)
             ORDER BY (k = ip_key) DESC,
                      (SELECT max((x::text)::bigint) FROM jsonb_array_elements(v) x) DESC
             LIMIT 256) s;
  END IF;
  UPDATE public.dashboard_share_links
     SET rate_state = jsonb_build_object('v', 2, 'link', link_arr, 'ips', ips),
         last_view_ip_masked = left(coalesce(p_ip_masked, ''), 64),
         last_user_agent = left(coalesce(p_user_agent, ''), 200)
   WHERE id = r.id;
  IF hits_ip >= r.rate_limit_per_min OR hits_link >= total_limit THEN
    PERFORM public.idm_audit('share_link_refused', 'dashboard_share_link', r.id::text, NULL,
      jsonb_build_object('reason', 'rate_limited',
        'scope', CASE WHEN hits_ip >= r.rate_limit_per_min THEN 'ip' ELSE 'link' END,
        'token_hash', p_token_hash,
        'ip_masked', left(coalesce(p_ip_masked, ''), 64), 'user_agent', left(coalesce(p_user_agent, ''), 200)), NULL);
    RETURN jsonb_build_object('status', 'rate_limited', 'retry_after', 60);
  END IF;
  END IF;

  -- A guessed/swapped target or project never crosses: the stored binding is the only target served.
  IF p_expect IS NOT NULL AND jsonb_typeof(p_expect) = 'object' AND (
       (p_expect ? 'target_kind' AND coalesce(p_expect ->> 'target_kind', '') <> r.target_kind)
    OR (p_expect ? 'target_id' AND coalesce(p_expect ->> 'target_id', '') IS DISTINCT FROM coalesce(r.target_id, ''))
    OR (p_expect ? 'project_id' AND coalesce(p_expect ->> 'project_id', '') IS DISTINCT FROM coalesce(r.project_id::text, ''))) THEN
    PERFORM public.idm_audit('share_link_refused', 'dashboard_share_link', r.id::text, NULL,
      jsonb_build_object('reason', 'target_mismatch', 'token_hash', p_token_hash,
        'ip_masked', left(coalesce(p_ip_masked, ''), 64), 'user_agent', left(coalesce(p_user_agent, ''), 200)), NULL);
    RETURN jsonb_build_object('status', 'not_found');
  END IF;

  IF (cfg ->> 'kill_switch')::boolean OR NOT (cfg ->> 'public_enabled')::boolean
     OR NOT (cfg -> 'allowed_targets') ? r.target_kind THEN
    status := 'forbidden'; refuse := 'kill_switch_or_disabled';
  ELSIF r.revoked_at IS NOT NULL THEN
    status := 'gone'; refuse := 'revoked';
  ELSIF r.expires_at <= now_ts THEN
    status := 'gone'; refuse := 'expired';
    IF r.expired_at IS NULL THEN
      UPDATE public.dashboard_share_links SET expired_at = now_ts WHERE id = r.id;
      PERFORM public.idm_audit('share_link_expired', 'dashboard_share_link', r.id::text, NULL,
        jsonb_build_object('token_hash', p_token_hash, 'expires_at', r.expires_at), NULL);
      PERFORM public.share_link_outbox(r.id, 'share_link_expired', jsonb_build_object('target_kind', r.target_kind));
    END IF;
  ELSIF r.max_views IS NOT NULL AND r.view_count >= r.max_views THEN
    status := 'gone'; refuse := 'max_views';
  ELSIF r.project_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM public.projects pr WHERE pr.id = r.project_id AND coalesce(pr.is_active, true)
          AND pr.status NOT IN ('complete', 'terminated')) THEN
    status := 'gone'; refuse := 'project_closed';
    UPDATE public.dashboard_share_links SET revoked_at = now_ts, revoke_reason = 'project closed' WHERE id = r.id AND revoked_at IS NULL;
    PERFORM public.share_link_outbox(r.id, 'share_link_revoked', jsonb_build_object('reason', 'project_closed'));
  ELSIF r.target_kind = 'report_pack' AND NOT EXISTS (
       SELECT 1 FROM public.report_packs rp WHERE rp.id = r.target_id::uuid AND rp.removed_at IS NULL) THEN
    status := 'gone'; refuse := 'report_deleted';
    UPDATE public.dashboard_share_links SET revoked_at = now_ts, revoke_reason = 'report deleted' WHERE id = r.id AND revoked_at IS NULL;
    PERFORM public.share_link_outbox(r.id, 'share_link_revoked', jsonb_build_object('reason', 'report_deleted'));
  ELSE
    SELECT EXISTS (SELECT 1 FROM public.users u WHERE u.id = r.created_by AND u.status = 'active' AND u.deleted_at IS NULL)
      INTO creator_ok;
    IF NOT creator_ok
       OR (r.target_kind = 'dashboard' AND coalesce(array_length(public.app_dashboard_tabs(r.created_by), 1), 0) = 0) THEN
      status := 'gone'; refuse := 'creator_permission_withdrawn';
      UPDATE public.dashboard_share_links SET revoked_at = now_ts, revoke_reason = 'creator permission withdrawn'
       WHERE id = r.id AND revoked_at IS NULL;
      PERFORM public.share_link_outbox(r.id, 'share_link_revoked', jsonb_build_object('reason', 'creator_permission_withdrawn'));
    END IF;
  END IF;

  IF status IS NOT NULL THEN
    PERFORM public.idm_audit('share_link_refused', 'dashboard_share_link', r.id::text, NULL,
      jsonb_build_object('reason', refuse, 'token_hash', p_token_hash,
        'ip_masked', left(coalesce(p_ip_masked, ''), 64), 'user_agent', left(coalesce(p_user_agent, ''), 200)), NULL);
    RETURN jsonb_build_object('status', status, 'reason', refuse);
  END IF;

  IF NOT p_count_view THEN
    RETURN jsonb_build_object('status', 'ok', 'id', r.id, 'label', r.label, 'target_kind', r.target_kind,
      'target_id', r.target_id, 'project_id', r.project_id, 'expires_at', r.expires_at,
      'snapshot_as_of', r.snapshot_as_of, 'has_passcode', r.passcode_hash IS NOT NULL,
      'passcode_hash', r.passcode_hash, 'allow_contacts', r.allow_contacts, 'allow_prices', r.allow_prices);
  END IF;

  UPDATE public.dashboard_share_links
     SET view_count = view_count + 1, open_count = open_count + 1, last_opened_at = now_ts
   WHERE id = r.id RETURNING * INTO r;
  PERFORM public.idm_audit('share_link_viewed', 'dashboard_share_link', r.id::text, NULL,
    jsonb_build_object('target_kind', r.target_kind, 'target_id', r.target_id, 'project_id', r.project_id,
      'token_hash', p_token_hash, 'view_count', r.view_count,
      'ip_masked', left(coalesce(p_ip_masked, ''), 64), 'user_agent', left(coalesce(p_user_agent, ''), 200)), NULL);
  RETURN jsonb_build_object('status', 'ok', 'id', r.id, 'label', r.label, 'target_kind', r.target_kind,
    'target_id', r.target_id, 'project_id', r.project_id, 'expires_at', r.expires_at,
    'snapshot_as_of', r.snapshot_as_of, 'view_count', r.view_count, 'max_views', r.max_views,
    'allow_contacts', r.allow_contacts, 'allow_prices', r.allow_prices, 'snapshot', r.snapshot);
END $$;

-- 2. QR party identity: portal_member_gate replaces the edit substitute -----
-- May the signed-in actor act on this entity? System Admin, or the module
-- right in the entity region plus project membership when the entity belongs
-- to a project. A party-assigned record additionally proves the party
-- identity of a portal-bound account (999688, over 12730); see header.
CREATE OR REPLACE FUNCTION public.qr_actor_can(p_info jsonb, p_action text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  a uuid := public.app_actor();
  regs integer[];
  region integer := nullif(p_info ->> 'region_id', '')::integer;
  project uuid := nullif(p_info ->> 'project_id', '')::uuid;
  assigned uuid := nullif(p_info ->> 'assigned_party_id', '')::uuid;
  party_proven boolean;
BEGIN
  -- grant-gate: internal helper of the QR doors; answers only for app_actor().
  IF a IS NULL THEN RETURN false; END IF;
  IF public.app_actor_is_system_admin() THEN RETURN true; END IF;
  IF assigned IS NOT NULL AND public.portal_member_of(a) THEN
    -- A portal-bound account: prove it is an active member of the party this
    -- record is assigned to (portal on, party active, company not suspended),
    -- and that any external identity bound to the account agrees.
    party_proven := public.portal_member_gate(a, assigned)
      AND NOT EXISTS (SELECT 1 FROM public.external_identities g
                       WHERE g.user_id = a
                         AND (g.party_id <> assigned OR g.status <> 'active'));
    IF NOT party_proven THEN RETURN false; END IF;
    IF p_action = 'view' THEN
      -- The party proof is the authorisation to resolve its own assigned
      -- record; a contractor account holds no module right or project
      -- membership. qr_label_resolve still requires the matching project.
      RETURN true;
    END IF;
    -- Edit actions fall through: party membership alone never grants
    -- ensure/rotate/revoke/scans.
  END IF;
  regs := public.wf_actor_regions(p_info ->> 'module', p_action::"PermissionAction");
  IF regs IS NOT NULL THEN
    IF region IS NOT NULL AND NOT (region = ANY (regs)) THEN RETURN false; END IF;
    IF region IS NULL AND cardinality(regs) = 0 THEN RETURN false; END IF;
  END IF;
  IF project IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.project_members pm WHERE pm.project_id = project AND pm.user_id = a
  ) THEN RETURN false; END IF;
  RETURN true;
END $$;
