-- 8029_outbound_kinds_union: the destination kinds of 3813 (whatsapp, sms, telegram, mock) and of 5066 (chat) in one constraint.
-- Mirror: db/sql/8029_outbound_kinds_union.sql (kept identical).
--
-- Why: 5066 drops every kind check of outbound_destinations and adds one that allows only webhook, email and chat. It runs after 3813, so the kinds of 3813 are refused
-- again (a mock or channel destination answers 422, the channels card and the recipient channels cannot be saved). Both lists belong together.
-- What it does: replaces the kind check with the union of the two lists. Nothing else changes: the webhook URL check, the secret check and the chat events check of 5066 stay.
-- What it does not add: no table, no permission key, no role, no widening of any grant. 3813 and 5066 are not edited.

ALTER TABLE outbound_destinations DROP CONSTRAINT IF EXISTS outbound_destinations_kind_ck;
ALTER TABLE outbound_destinations DROP CONSTRAINT IF EXISTS outbound_destinations_kind_chk;
ALTER TABLE outbound_destinations ADD CONSTRAINT outbound_destinations_kind_chk CHECK (kind IN ('webhook', 'email', 'chat', 'whatsapp', 'sms', 'telegram', 'mock'));
