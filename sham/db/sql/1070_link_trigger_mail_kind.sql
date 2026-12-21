-- 1070: the mail kind 'alert_rule' written by the cross-module triggers (628 / 0629) joins mail_kind_catalogue() again. Migration 824 (field trips) redefines the whole
-- catalogue after 628 ran and does not list it, so the kind is patched in place once more, after 824. Only mail_kind_catalogue() is touched (idempotent, anchor checked:
-- raises when the end of the kind list is not found). Additive; SAFE TO REPEAT.
-- Mirror: db/sql/1070_link_trigger_mail_kind.sql (kept byte-identical to prisma/migrations/1070_link_trigger_mail_kind/migration.sql).
SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.mail_kind_catalogue()'::regprocedure);
  IF position('''alert_rule''' IN def) = 0 THEN
    IF def !~ E'\\n\\s*\\]\\) WITH ORDINALITY' THEN RAISE EXCEPTION 'mail_kind_catalogue: the end of the kind list was not found'; END IF;
    def := regexp_replace(def, E'(\\n\\s*)\\]\\) WITH ORDINALITY', E',\\1  ''alert_rule''\\1]) WITH ORDINALITY');
    EXECUTE def;
  END IF;
END $$;
