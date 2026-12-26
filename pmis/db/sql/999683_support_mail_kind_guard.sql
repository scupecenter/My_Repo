-- 999683_support_mail_kind_guard: the support-ticket mail kind joins
-- mail_kind_catalogue() (the 99976 in-place pattern), so ticket email
-- delivery (9704) is a catalogued kind Settings can offer. Late guard:
-- 9704 replays before later catalogue redefinitions in lexicographic order,
-- so the kind is patched in here. Mirror: db/sql/999683_support_mail_kind_guard.sql
-- (kept byte-identical). Additive, SAFE TO REPEAT.
SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE def text; before text;
BEGIN
  def := pg_get_functiondef('public.mail_kind_catalogue()'::regprocedure);
  IF position('''support_ticket''' IN def) = 0 THEN
    before := def;
    def := replace(def, ']) WITH ORDINALITY', ', ''support_ticket'']) WITH ORDINALITY');
    IF def = before THEN RAISE EXCEPTION 'mail_kind_catalogue: the end of the kind list was not found'; END IF;
    EXECUTE def;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.mail_kind_catalogue()) c
                  WHERE c ->> 'kind' = 'support_ticket') THEN
    RAISE EXCEPTION 'mail_kind_catalogue: support_ticket is still missing after the patch';
  END IF;
END $$;
