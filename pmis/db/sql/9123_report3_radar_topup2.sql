-- 9123_report3_radar_topup2 (FT2-07 / FT2-09): expiry-radar entries for the rate_cards and look_ahead registers.
-- Mirror: db/sql/9123_report3_radar_topup2.sql (byte-identical).
--
-- Follow-up of 9122. The rate_cards (8261) and look_ahead (8263) registers were not on main when 9122 ran, so 9122 left them out
-- (the radar screen refuses a list that names a register that is not there). Merge this after the two register carriers. It adds,
-- only when the register exists, is active and enabled, and no entry exists yet (an admin edit in Settings > Expiry radar is never
-- overwritten):
--   rate_cards.valid_to        lead 30, 14, 7 days
--   look_ahead.constraint_due  lead 7, 3, 1, 0 days
-- Settings data only: no table, grant, permission key, endpoint or RLS change. Idempotent. Merged before a carrier it does nothing for it.
UPDATE settings
   SET value = jsonb_set(value, '{registers,rate_cards}', '{"field": "valid_to", "lead_days": [30, 14, 7]}'::jsonb, true),
       updated_at = now()
 WHERE key = 'expiry.radar'
   AND jsonb_typeof(value -> 'registers') = 'object'
   AND NOT (value -> 'registers') ? 'rate_cards'
   AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = 'rate_cards' AND d.is_active AND d.enabled);

UPDATE settings
   SET value = jsonb_set(value, '{registers,look_ahead}', '{"field": "constraint_due", "lead_days": [7, 3, 1, 0]}'::jsonb, true),
       updated_at = now()
 WHERE key = 'expiry.radar'
   AND jsonb_typeof(value -> 'registers') = 'object'
   AND NOT (value -> 'registers') ? 'look_ahead'
   AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = 'look_ahead' AND d.is_active AND d.enabled);
