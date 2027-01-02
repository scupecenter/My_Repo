-- 1390: the appearance dimensions gain `show_confirmations` and `confirm_countdown` (Settings redesign: personal "Show confirmations" switch and the
-- length of the countdown on high-risk confirmations).
-- Mirror of this file: apps/api/prisma/migrations/202701021340_confirmation_prefs/migration.sql (kept byte-identical).
--
-- WHY. Both choices were first saved per browser (lib/confirmPrefs.ts). The owner chose the server so they follow the person across devices and so the
-- organization can set a default countdown. The personal appearance framework (users.ui_prefs, organization defaults, the admin personal-choice lock, the
-- audited idm_update_own_profile door, the Settings > Identity editors) already carries each per-user choice, so these join it as two dimensions.
--
-- WHAT THIS ADDS. `show_confirmations` ('on' = today, 'off') and `confirm_countdown` ('0' = no wait, '3', '5' = default, '8', '10', '15', '30' seconds)
-- in ui_pref_options() and ui_pref_defaults(). ui_prefs_sanitize() reads the options list, so the dimensions are accepted, validated, audited,
-- defaulted and locked with no further code. Values are strings like every other dimension.
--
-- Idempotent in-place patch (as 0581 and 0842): the stored function text is edited only when the dimension is missing. Safe to run twice.
-- No table, no column, no permission, no role or grant change. Nothing in Security is touched.

-- ARC-03: ui-pref dimensions as cat_enum_item rows (ui_pref_options/ui_pref_defaults read the catalogue; converted in 202701021340_confirmation_prefs).
INSERT INTO public.cat_enum_item (catalogue, key, attrs, ord, added_in)
SELECT 'ui_pref_options', 'show_confirmations', to_jsonb(ARRAY['on', 'off']::text[]),
       COALESCE((SELECT max(ord) FROM public.cat_enum_item
                  WHERE catalogue = 'ui_pref_options' AND key <> '__shape'), 0) + 1,
       '202701021340_confirmation_prefs'
ON CONFLICT (catalogue, key) DO UPDATE SET attrs = EXCLUDED.attrs;
INSERT INTO public.cat_enum_item (catalogue, key, attrs, ord, added_in)
SELECT 'ui_pref_options', 'confirm_countdown', to_jsonb(ARRAY['0', '3', '5', '8', '10', '15', '30']::text[]),
       COALESCE((SELECT max(ord) FROM public.cat_enum_item
                  WHERE catalogue = 'ui_pref_options' AND key <> '__shape'), 0) + 1,
       '202701021340_confirmation_prefs'
ON CONFLICT (catalogue, key) DO UPDATE SET attrs = EXCLUDED.attrs;
INSERT INTO public.cat_enum_item (catalogue, key, attrs, ord, added_in)
SELECT 'ui_pref_defaults', 'show_confirmations', to_jsonb('on'::text),
       COALESCE((SELECT max(ord) FROM public.cat_enum_item
                  WHERE catalogue = 'ui_pref_defaults' AND key <> '__shape'), 0) + 1,
       '202701021340_confirmation_prefs'
ON CONFLICT (catalogue, key) DO UPDATE SET attrs = EXCLUDED.attrs;
INSERT INTO public.cat_enum_item (catalogue, key, attrs, ord, added_in)
SELECT 'ui_pref_defaults', 'confirm_countdown', to_jsonb('5'::text),
       COALESCE((SELECT max(ord) FROM public.cat_enum_item
                  WHERE catalogue = 'ui_pref_defaults' AND key <> '__shape'), 0) + 1,
       '202701021340_confirmation_prefs'
ON CONFLICT (catalogue, key) DO UPDATE SET attrs = EXCLUDED.attrs;
