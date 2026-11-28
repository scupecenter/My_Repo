# Settings: search and "where used" per setting

Status: SPEC (draft PR, build follows in the same PR). Product: Telecom Site Delivery Workspace. Non-AI, additive, web only (no migration, no new endpoint).

## What it does
1. **Search box** at the top of Administration > Settings (every tab). Typing filters all sections the person may open (admin-only sections stay hidden for others) by tab name, section name, the one-line description of the tab and a keyword list per section, in English and Arabic. Each hit shows "Tab > Section" and opens that section. Arrow keys and Enter work; Escape clears. No hit shows a plain "nothing found" line.
2. **Where used** under the title of every section: a collapsed "Where this is used" list of the screens, reports, cards and rules that read the setting, each a link to that screen where one exists. One entry list per section, EN and AR, kept in one file (`settingsWhereUsed.ts`).
3. A test fails if a section of `SETTINGS_TABS` has no where-used entry or no search keywords, so a new section cannot ship without both.

## Reuse
- Sections come from `SETTINGS_TABS` (the same list the tabs, the index page and the routes use). Labels come from the existing `settings.tab_*` and `settings.section_*` keys. No second list of settings.
- Admin-only filtering uses the same rule as the sub-navigation.

## Limits and choices
- Client side only: the index is built from the tab list and i18n at render time, so it cannot drift from the real sections.
- Search is a case-insensitive substring match on whole words and prefixes; Arabic is matched as typed (no diacritics stripping beyond removing tatweel).
- Where-used lists are written by hand from the code and `docs/reference/relations-map.md`; a wrong entry is a docs bug, not a permission matter. Links never grant access: a screen the person may not open shows no link.

## Out of scope
AI search, per-field search inside a section, server-side usage tracking.
