-- 202701021330_ai_write_hitl_lock: #1775 owner decision 2027-01-02.
-- The AI proposes a draft and a human approves, always (can_execute=false,
-- HITL). The write link itself was already built (2020, governance 9661):
-- closed proposal kinds, dry-run, ai_write_requests audit, approve/reject
-- by the asker through the existing doors. The one gap: approval_required
-- could still be stored false (settings UI checkbox, admin door relaxing
-- path, gate return), even though propose() never auto-executes. This
-- migration locks it true at every layer, patched in place from
-- pg_get_functiondef() so later patches to the same doors stay:
--   1. ai_write_gate always returns approval_required=true.
--   2. admin_set_ai_write_config normalises every scope to true before the
--      relaxing/staging logic, so no save or staged confirm can store false.
--   3. Stored ai.config write scopes and any staged change are forced true.
--   4. Pending ai_write_requests rows are forced approval_required=true.
-- No table, grant, role, permission or route change; CREATE OR REPLACE via
-- the patched definition keeps owner and ACL.
-- Mirror: db/sql/202701021330_ai_write_hitl_lock.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  anchor text;
BEGIN
  -- 1. Gate: approval always required, whatever the stored scope says.
  def := pg_get_functiondef('public.ai_write_gate(text,boolean)'::regprocedure);
  anchor := $q$RETURN jsonb_build_object('approval_required', p_scope = 'status_moves' OR (sc ->> 'approval_required')::boolean);$q$;
  IF position(anchor in def) = 0 THEN
    RAISE EXCEPTION '202701021330: ai_write_gate anchor not found';
  END IF;
  def := replace(def, anchor,
    $q$RETURN jsonb_build_object('approval_required', true); -- #1775 HITL lock: a human always approves$q$);
  EXECUTE def;

  -- 2. Admin door: normalise before relaxing/staging is computed.
  def := pg_get_functiondef('public.admin_set_ai_write_config(jsonb,text,integer)'::regprocedure);
  anchor := $q$  IF cur - 'staged' = p_body THEN$q$;
  IF position(anchor in def) = 0 THEN
    RAISE EXCEPTION '202701021330: admin_set_ai_write_config anchor not found';
  END IF;
  def := replace(def, anchor,
    $q$  -- #1775 HITL lock: approval is always required; no save stores false.
  FOREACH sc IN ARRAY scopes LOOP
    p_body := jsonb_set(p_body, ARRAY['scopes', sc, 'approval_required'], 'true'::jsonb, false);
  END LOOP;
  IF cur - 'staged' = p_body THEN$q$);
  EXECUTE def;
END $$;

-- 3. Stored config and any staged change: force every scope true.
UPDATE public.settings
   SET value = jsonb_set(value, '{write,scopes}',
         (SELECT coalesce(jsonb_object_agg(k, v || '{"approval_required": true}'::jsonb), '{}'::jsonb)
            FROM jsonb_each(coalesce(value #> '{write,scopes}', '{}'::jsonb)) AS e(k, v)), true),
       updated_at = clock_timestamp()
 WHERE key = 'ai.config' AND value #> '{write,scopes}' IS NOT NULL;

UPDATE public.settings
   SET value = jsonb_set(value, '{write,staged,change,scopes}',
         (SELECT coalesce(jsonb_object_agg(k, v || '{"approval_required": true}'::jsonb), '{}'::jsonb)
            FROM jsonb_each(coalesce(value #> '{write,staged,change,scopes}', '{}'::jsonb)) AS e(k, v)), true),
       updated_at = clock_timestamp()
 WHERE key = 'ai.config' AND value #> '{write,staged,change,scopes}' IS NOT NULL;

-- 4. Pending proposals wait for the human, recorded as such.
UPDATE public.ai_write_requests
   SET approval_required = true
 WHERE status = 'proposed' AND approval_required IS DISTINCT FROM true;
