-- 8012_link_trigger_proposal_notify: F3 (deep review 2026-12-05, area 4). Proposals and notifications only; no record is ever written in place, no new table,
-- no grant or permission change.
-- Mirror: db/sql/8012_link_trigger_proposal_notify.sql (kept identical to prisma/migrations/8012_link_trigger_proposal_notify/migration.sql).
--
-- F3: link_triggers_run() (0629) notifies only if no unread notification with the same title exists for the user, so one unread proposal notification
--   swallows every later proposal's notification to that user (the guard has no proposal/target identity). Contrast alert_rule_notify (0342:157-160),
--   which dedupes correctly by (rule, period, target) in alert_rule_fires.
-- Fix: dedupe per proposal. The notification body now carries the proposal's content key -- the target record, the field, and the before -> after values --
--   and the guard skips only an unread notification with the same title AND the same body. Each proposal notifies its holders once; a later, different
--   proposal still notifies; a repeat run of the same proposal notifies nobody twice (the proposal itself is unique per trigger and source version, and
--   link_trigger_pending() never returns it again). The title stays 'Proposed update from a linked record'. Patched in place on the stored text
--   (repo rule 3), idempotent, anchor-checked.
-- Out of scope, by design: link_triggers_run_record() (open PR #2939, the F1 holder-side run) carries the same old guard in its own copy of this block;
--   it is F1/U-18 territory and is NOT touched here -- when that work lands, the same per-proposal guard belongs in it (this migration's anchors and
--   body text are written to apply there unchanged).
SELECT set_config('app.region_ids', '*', true);

DO $patch$
DECLARE
  def text;
  old_guard text := $g$AND x.title = 'Proposed update from a linked record') THEN$g$;
  old_body text := $b$'A linked record changed. Review the proposed new version of ' || coalesce(r.target_code, r.target_register) || ' (' || t.target_field || ').'$b$;
  new_body text := $b$'A linked record changed. Review the proposed new version of ' || coalesce(r.target_code, r.target_register) || ' (' || t.target_field || '): ' || coalesce(r.before_value, '(empty)') || ' → ' || r.after_value || '.'$b$;
  new_guard text;
BEGIN
  def := pg_get_functiondef('public.link_triggers_run()'::regprocedure);
  IF position(new_body IN def) = 0 THEN
    IF position(old_guard IN def) = 0 THEN RAISE EXCEPTION 'link_triggers_run: the notification guard anchor was not found'; END IF;
    IF position(old_body IN def) = 0 THEN RAISE EXCEPTION 'link_triggers_run: the notification body anchor was not found'; END IF;
    new_guard := $g$AND x.title = 'Proposed update from a linked record'
                           AND x.body = $g$ || new_body || $g$) THEN$g$;
    def := replace(def, old_guard, new_guard);
    def := replace(def, old_body, new_body);
    EXECUTE def;
  END IF;
END $patch$;

-- The same per-proposal guard in the automation copy of this block (4297 automation_flow_fire,
-- link_proposal action): its body/guard use pend/lt, so the anchors differ; patched in place,
-- idempotent, anchor-checked. On a fresh install 4297 runs before 8012, so the function exists.
DO $patch$
DECLARE
  def text;
  old_guard text := $g$AND x.title = 'Proposed update from a linked record') THEN$g$;
  old_body text := $b$'A linked record changed. Review the proposed new version of ' || coalesce(pend.target_code, pend.target_register) || ' (' || lt.target_field || ').'$b$;
  new_body text := $b$'A linked record changed. Review the proposed new version of ' || coalesce(pend.target_code, pend.target_register) || ' (' || lt.target_field || '): ' || coalesce(pend.before_value, '(empty)') || ' → ' || pend.after_value || '.'$b$;
  new_guard text;
BEGIN
  def := pg_get_functiondef('public.automation_flow_fire(uuid,text,text,jsonb)'::regprocedure);
  IF position(new_body IN def) = 0 THEN
    IF position(old_guard IN def) = 0 THEN RAISE EXCEPTION 'automation_flow_fire: the notification guard anchor was not found'; END IF;
    IF position(old_body IN def) = 0 THEN RAISE EXCEPTION 'automation_flow_fire: the notification body anchor was not found'; END IF;
    new_guard := $g$AND x.title = 'Proposed update from a linked record'
                                 AND x.body = $g$ || new_body || $g$) THEN$g$;
    def := replace(def, old_guard, new_guard);
    def := replace(def, old_body, new_body);
    EXECUTE def;
  END IF;
END $patch$;
