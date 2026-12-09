-- 9140_expiry_radar_lead_zero (FT-45): the Settings screen of the expiry radar accepts a lead time of 0 (a warning on the day the date falls).
-- Mirror: db/sql/9140_expiry_radar_lead_zero.sql (byte-identical).
--
-- admin_set_expiry_radar (0760, rebuilt by 1450 and 4730) refused a lead time below 1 ('Whole days from 1 to 365'), so an entry seeded with 0
-- (for example look_ahead.constraint_due, lead 7, 3, 1, 0) could not be saved again from the screen. The notice job (expiry_radar_notify) already reads 0:
-- a date that falls today gets the step 0. This patches the validation in place (0361 pattern; each anchor must exist) to whole days from 0 to 365.
-- No table, grant, permission key, endpoint or RLS change; no seed is changed. Idempotent.
DO $$
DECLARE def text;
  old_rng text := '(l #>> ''{}'')::numeric NOT BETWEEN 1 AND 365';
  new_rng text := '(l #>> ''{}'')::numeric NOT BETWEEN 0 AND 365';
BEGIN
  def := pg_get_functiondef('public.admin_set_expiry_radar(jsonb,text,integer)'::regprocedure);
  IF position(new_rng IN def) = 0 THEN
    IF position(old_rng IN def) = 0 THEN RAISE EXCEPTION 'admin_set_expiry_radar: the lead range anchor was not found'; END IF;
    IF position('Whole days from 1 to 365.' IN def) = 0 THEN RAISE EXCEPTION 'admin_set_expiry_radar: the lead message anchor was not found'; END IF;
    def := replace(def, old_rng, new_rng);
    def := replace(def, 'Whole days from 1 to 365.', 'Whole days from 0 to 365.');
    EXECUTE def;
  END IF;
END $$;

-- The CI race this branch hit (PR #3472, notification-policy-applied.test.ts:113 'expected 2 to be 1'): the API suites share one database and
-- notification-personal.test.ts also calls notif_policy_tick. Two ticks that run at the same moment both pass the NOT EXISTS dedupe and insert the
-- same reminder twice. Serialise the tick (044/045 pattern): the second tick waits for the first to commit and then sees its rows.
DO $$
DECLARE def text;
  anchor text := E'BEGIN\n  IF enabled THEN';
  locked text := E'BEGIN\n  PERFORM pg_advisory_xact_lock(hashtext(''pmis.notif_policy_tick''));\n  IF enabled THEN';
BEGIN
  def := pg_get_functiondef('public.notif_policy_tick(timestamptz)'::regprocedure);
  IF position('pmis.notif_policy_tick' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'notif_policy_tick: the tick anchor was not found'; END IF;
    def := replace(def, anchor, locked);
    EXECUTE def;
  END IF;
END $$;
