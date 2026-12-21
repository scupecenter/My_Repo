-- 9668_notification_channel_kinds_after_chat (contract 0.15.9668, N-063): the union of 4038 and 5066.
-- Mirror: db/sql/9668_notification_channel_kinds_after_chat.sql (kept byte-identical).
--
-- 4038 added the messenger channel kinds (whatsapp, sms, telegram, mock); 5066 then re-created the kind CHECK and
-- admin_save_outbound_destination with (webhook, email, chat) only, which dropped the channel kinds again. This
-- migration restores the union in both places: the kind CHECK is (webhook, email, chat, whatsapp, sms, telegram,
-- mock) plus the custom_* kinds of 9627, and admin_save_outbound_destination is patched in place from the stored
-- 5066 text with the same asserted,
-- idempotent replaces as 4038 (the target rules for the channel kinds ride on the email line).
-- What it does not add: no table, no permission key, no role, no grant. The function keeps its owner and grants
-- (EXECUTE recreates it from its stored text, which preserves both).

ALTER TABLE outbound_destinations DROP CONSTRAINT IF EXISTS outbound_destinations_kind_ck;
ALTER TABLE outbound_destinations DROP CONSTRAINT IF EXISTS outbound_destinations_kind_chk;
ALTER TABLE outbound_destinations ADD CONSTRAINT outbound_destinations_kind_chk CHECK (kind IN ('webhook', 'email', 'chat', 'whatsapp', 'sms', 'telegram', 'mock') OR kind ~ '^custom_[a-z][a-z0-9_]{1,39}$');

-- The destination door accepts the channel kinds again. Same patch as 4038, now against the 5066 body; the guard
-- skips the patch when it has already run.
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
