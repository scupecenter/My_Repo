-- 9122_report3_radar_topup (FT2-06 / FT2-07 / FT2-09): expiry-radar entries for the
-- tenders, rate_cards and look_ahead registers.
-- Mirror: db/sql/9122_report3_radar_topup.sql (byte-identical).
--
-- The three registers (8260 tenders, 8261 rate_cards, 8263 look_ahead) carry an
-- actionable date but no expiry-radar seed, unlike the other Report 3 registers
-- (site_access valid_to, rfi/referrals response_due_date, staff_competencies
-- expiry_date). This adds, only when no entry exists yet (an admin edit in
-- Settings > Expiry radar is never overwritten):
--   tenders.closing_date       lead 14, 7, 3, 1 days
--   rate_cards.valid_to        lead 30, 14, 7 days
--   look_ahead.constraint_due  lead 7, 3, 1, 0 days
-- Settings data only: no table, grant, permission key, endpoint or RLS change.
-- An entry is added only when its register exists and is active and enabled: the
-- radar screen refuses a list that names a register that is not there. A carrier
-- that merges after this migration needs the same top-up in its own migration.
-- Idempotent.
UPDATE settings
   SET value = jsonb_set(value, '{registers,tenders}', '{"field": "closing_date", "lead_days": [14, 7, 3, 1]}'::jsonb, true),
       updated_at = now()
 WHERE key = 'expiry.radar'
   AND jsonb_typeof(value -> 'registers') = 'object'
   AND NOT (value -> 'registers') ? 'tenders'
   AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = 'tenders' AND d.is_active AND d.enabled);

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
