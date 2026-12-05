-- 8029_outbound_kinds_union: the destination kinds of 3813 (whatsapp, sms, telegram, mock) and of 5066 (chat) in one constraint.
-- Mirror: db/sql/8029_outbound_kinds_union.sql (kept identical).
--
-- Why: 5066 drops every kind check of outbound_destinations and adds one that allows only webhook, email and chat. It runs after 3813, so the kinds of 3813 are refused
-- again (a mock or channel destination answers 422, the channels card and the recipient channels cannot be saved). Both lists belong together.
-- What it does: replaces the kind check with the union of the two lists, and puts the channel kinds back into the destination door admin_save_outbound_destination (5066 re-created it from the 0860 body, so the 3813 patch was gone and the door answered 422 for a channel kind). Nothing else changes: the webhook URL check, the secret check and the chat events check of 5066 stay.
-- What it does not add: no table, no permission key, no role, no widening of any grant. 3813 and 5066 are not edited.

ALTER TABLE outbound_destinations DROP CONSTRAINT IF EXISTS outbound_destinations_kind_ck;
ALTER TABLE outbound_destinations DROP CONSTRAINT IF EXISTS outbound_destinations_kind_chk;
ALTER TABLE outbound_destinations ADD CONSTRAINT outbound_destinations_kind_chk CHECK (kind IN ('webhook', 'email', 'chat', 'whatsapp', 'sms', 'telegram', 'mock'));

-- The destination door accepts the channel kinds again (patched in place from the stored text, asserted, idempotent): the target is a number in international form for
-- whatsapp and sms, a chat id or @name for telegram, any label for the mock. No secret is kept on a destination of these kinds (the key lives on the channel).
DO $$
DECLARE def text; n text; cnt int;
BEGIN
  def := pg_get_functiondef('public.admin_save_outbound_destination(uuid,text,text,text,text,text[],boolean,text,text[])'::regprocedure);
  IF position('telegram' IN def) = 0 THEN
    n := E'p_kind NOT IN (\'webhook\', \'email\', \'chat\') THEN errs := errs || public.reg_err_item(\'/kind\', \'invalid\', \'webhook, email or chat.\');';
    cnt := (length(def) - length(replace(def, n, ''))) / length(n);
    IF cnt <> 1 THEN RAISE EXCEPTION 'admin_save_outbound_destination: the kind line is there % times, expected 1', cnt; END IF;
    def := replace(def, n, E'p_kind NOT IN (\'webhook\', \'email\', \'chat\', \'whatsapp\', \'sms\', \'telegram\', \'mock\') THEN errs := errs || public.reg_err_item(\'/kind\', \'invalid\', \'webhook, email, chat, whatsapp, sms, telegram or mock.\');');
    n := E'A valid email address.\'); END IF;';
    cnt := (length(def) - length(replace(def, n, ''))) / length(n);
    IF cnt <> 1 THEN RAISE EXCEPTION 'admin_save_outbound_destination: the email line is there % times, expected 1', cnt; END IF;
    def := replace(def, n, n || E'\n  IF p_kind IN (\'whatsapp\', \'sms\') AND tgt !~ \'^\\+[1-9][0-9]{6,14}$\' THEN errs := errs || public.reg_err_item(\'/target\', \'invalid\', \'A number in international form, for example +218910000000.\'); END IF;'
      || E'\n  IF p_kind = \'telegram\' AND tgt !~ \'^(-?[0-9]{5,20}|@[A-Za-z0-9_]{5,32})$\' THEN errs := errs || public.reg_err_item(\'/target\', \'invalid\', \'A chat id or an @name.\'); END IF;'
      || E'\n  IF p_kind = \'mock\' AND char_length(tgt) NOT BETWEEN 5 AND 100 THEN errs := errs || public.reg_err_item(\'/target\', \'invalid\', \'5 to 100 characters.\'); END IF;');
    EXECUTE def;
  END IF;
END $$;
