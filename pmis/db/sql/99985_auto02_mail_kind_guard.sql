-- 99985_auto02_mail_kind_guard: the AUTO-02 predictive alert kind joins
-- mail_kind_catalogue() (the 9957 in-place pattern), so Settings can offer
-- it for mail; not recommended, nothing is mailed until an admin lists it.
-- Late guard: 12701 replays before the 824 catalogue redefinition in
-- lexicographic order, so the kind is patched in here, after it.
-- Mirror: apps/api/prisma/migrations/99985_auto02_mail_kind_guard/migration.sql
-- (kept byte-identical).
SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE def text; before text;
BEGIN
  def := pg_get_functiondef('public.mail_kind_catalogue()'::regprocedure);
  IF position('''sla_predictive_alert''' IN def) = 0 THEN
    before := def;
    def := replace(def, ']) WITH ORDINALITY', ', ''sla_predictive_alert'']) WITH ORDINALITY');
    IF def = before THEN RAISE EXCEPTION 'mail_kind_catalogue: the end of the kind list was not found'; END IF;
    EXECUTE def;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.mail_kind_catalogue()) c
                  WHERE c ->> 'kind' = 'sla_predictive_alert') THEN
    RAISE EXCEPTION 'mail_kind_catalogue: sla_predictive_alert is still missing after the patch';
  END IF;
END $$;
