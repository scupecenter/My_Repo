-- 9366_delay_party_generic_names: the delay party values are grid_power and optical_fiber after the rename 7500 (gecol -> grid_power, hlc -> optical_fiber).
-- Migration 8857 sorts after 7500 and wrote the old names back into task_delay_periods_party_check and delay_period_propose(), so on a database built from scratch
-- the renamed values were refused. Same shape as 8869 for 8005. Idempotent: on a database where 7500 already ran after 8857 nothing changes.
-- Mirror: db/sql/9366_delay_party_generic_names.sql (kept identical to prisma/migrations/9366_delay_party_generic_names/migration.sql).
--   Additive in effect: no table, grant or permission change; rows holding the old values are converted, nothing is deleted.

SELECT set_config('app.region_ids', '*', true);

DO $$
BEGIN
  IF NOT public.app_is_seeding() THEN
    RAISE EXCEPTION '9366: run as the migration role (member of pmis_migrator)';
  END IF;
END $$;

ALTER TABLE task_delay_periods DROP CONSTRAINT IF EXISTS task_delay_periods_party_check;
UPDATE task_delay_periods SET party = 'grid_power' WHERE party = 'gecol';
UPDATE task_delay_periods SET party = 'optical_fiber' WHERE party = 'hlc';
ALTER TABLE task_delay_periods ADD CONSTRAINT task_delay_periods_party_check
  CHECK (party IN ('grid_power', 'optical_fiber', 'client', 'contractor', 'external', 'sham'));

DO $$
DECLARE def text; patched text;
BEGIN
  def := pg_get_functiondef('public.delay_period_propose(uuid,date,date,text,uuid,text,text)'::regprocedure);
  patched := replace(replace(replace(replace(def,
    $a$('gecol', 'hlc', 'client', 'contractor', 'external', 'sham')$a$, $b$('grid_power', 'optical_fiber', 'client', 'contractor', 'external', 'sham')$b$),
    $a$The party is gecol, hlc, client, contractor, external or sham.$a$, $b$The party is grid_power, optical_fiber, client, contractor, external or sham.$b$),
    $a$'gecol'$a$, $b$'grid_power'$b$),
    $a$'hlc'$a$, $b$'optical_fiber'$b$);
  IF patched <> def THEN EXECUTE patched; END IF;
END $$;

DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM task_delay_periods WHERE party IN ('gecol', 'hlc', 'aljeel');
  IF n > 0 THEN RAISE EXCEPTION '9366: % delay periods still carry an old party value', n; END IF;
  IF pg_get_functiondef('public.delay_period_propose(uuid,date,date,text,uuid,text,text)'::regprocedure) ~* '(gecol|hlc)' THEN
    RAISE EXCEPTION '9366: delay_period_propose still names an old party';
  END IF;
END $$;
