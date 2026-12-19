-- 9910_site_hub_registry_guard: the site_hub section of ui.features (0997)
-- represented in the central settings registry (9639/9640).
-- Mirror: db/sql/9910_site_hub_registry_guard.sql (kept byte-identical).
--
-- Migration 0997 adds the "site_hub" section to the guarded ui.features
-- setting (Settings > Screens > Interface, owner door admin_set_ui_features):
-- pinned columns, scope order, default scopes, hidden columns and `names` —
-- the display names of the Site Hub inside a project and its sub-menus
-- (hub, design_acq, sow, cw, te, hoto, om, dismantle seventh and last).
-- An admin may rename any row, delete a sub-menu row and add a custom row
-- (at most 20 rows; en/ar 1 to 60 characters, unique in each language); the
-- hub row itself is never deletable, and deleting a sub-menu row removes
-- only its entry — its data and direct route stay. Dismantle is project
-- execution work as a Site Hub sub-menu inside Project, not PMO; PMO reads
-- authorized data only. But 0997 replays before 9639 creates
-- settings_registry in lexical order, so it cannot declare the section, and
-- the seeded ui.features description in 9639 predates it and never mentions
-- site_hub. This guard sorts after 9639/9640 and updates only the registry
-- row: description, where-used consumers and source. The stored value is
-- never touched, so admin-set names stay exactly as set; owner door, screen,
-- scopes, validation, editor and audit policy stay as declared in 9639/9640.
-- Number 9910 verified free 2026-12-19 in main, in this carrier (#1156) and
-- in the reservation registry, with no other claimant in the local claim
-- ledger; the reservation row lands with this migration.
-- RLS on settings_registry is unchanged (9639). Notifications stay central
-- (notify_emit); no table, permission or grant change.

SELECT set_config('app.region_ids', '*', true);

UPDATE public.settings_registry
SET description = 'The interface features (sections include polling, records, charts, data_hub, contractor_watch, cpm, site_hub). '
      || 'The site_hub section (0997) holds the Site Hub inside a project: pinned columns, scope order, default scopes, '
      || 'hidden columns and the sub-menu names (hub, design_acq, sow, cw, te, hoto, om, dismantle seventh and last); '
      || 'an admin may rename any name row, delete a sub-menu row and add a custom row from Settings > Screens > Interface '
      || '(at most 20 rows, en/ar 1 to 60 characters, unique in each language), the hub row is never deletable, and '
      || 'deleting a sub-menu row removes only its entry while its data and direct route stay. Dismantle is a Site Hub '
      || 'sub-menu inside Project, not PMO. Changed only through admin_set_ui_features.',
    consumers = CASE
      WHEN consumers @> '[{"route": "/registers/dismantle"}]'::jsonb THEN consumers
      ELSE consumers || '[{"surface": "web", "route": "/registers/dismantle", "en": "Project Site Hub sub-menus (Dismantle seventh)", "ar": "قوائم مركز المواقع داخل المشروع (الفك سابعًا)"}, {"surface": "web", "route": "/sites?layout=hub&scope=dismantle", "en": "Site Hub inside Project, Dismantle scope", "ar": "مركز المواقع داخل المشروع، نطاق الفك"}]'::jsonb
    END,
    source = source || '; site_hub section declared by 9910 (section seeded by 0997, value untouched)',
    updated_at = now()
WHERE key = 'ui.features'
  AND description NOT LIKE '%site_hub%';

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('site_hub_registry_guard_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9910, 'key', 'ui.features', 'section', 'site_hub'),
        'The site_hub section of ui.features represented in the central settings registry: description and where-used consumers updated, stored value untouched (migration 9910).');
