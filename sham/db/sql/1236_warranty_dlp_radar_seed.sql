-- 1236: warranty and DLP end dates join the default expiry radar (FINAL-D1 follow-up).
--
-- WHAT. Adds `warranty_dlp` (field `end_date`, lead times 90, 30 and 7 days) to the setting `expiry.radar`, only when the register exists, the setting exists
-- and has no entry for it yet. An admin edits or removes the entry in Settings as before; nothing already set is changed. The entry only drives in-app notices
-- (bell) and the dashboard alerts strip; a register with no records has nothing to show. No table, no permission, no data change. Safe to run twice.
UPDATE settings
   SET value = jsonb_set(value, '{registers,warranty_dlp}', '{"field": "end_date", "lead_days": [90, 30, 7]}'::jsonb, true),
       updated_at = now()
 WHERE key = 'expiry.radar'
   AND jsonb_typeof(value -> 'registers') = 'object'
   AND NOT (value -> 'registers') ? 'warranty_dlp'
   AND EXISTS (SELECT 1 FROM register_definitions WHERE register_key = 'warranty_dlp');
