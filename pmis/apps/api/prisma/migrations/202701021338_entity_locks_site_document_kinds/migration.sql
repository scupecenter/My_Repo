-- Migration 8076 (ENG-10 follow-up, no new table, no new key, no grant): the entity_locks target_kind CHECK keeps the 'site' and 'document' kinds.
-- 1470 widened the CHECK for the site and document locks; 4819 (register locks mirror) later rewrote the CHECK without them, so a site or document lock answered an error.
-- This puts them back next to 'register_record'. Additive and idempotent. Mirror: db/sql/202701021338_entity_locks_site_document_kinds.sql (byte-identical).
ALTER TABLE entity_locks DROP CONSTRAINT IF EXISTS entity_locks_target_kind_check;
ALTER TABLE entity_locks ADD CONSTRAINT entity_locks_target_kind_check CHECK (target_kind IN ('wh_item', 'wh_movement', 'daily_plan', 'daily_plan_row', 'register_record', 'site', 'document'));
