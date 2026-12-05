# Site templates library (FT-20, migration 8027)

Muse's task list had FT-20 as a name only (no definition was found). Built on the agreed default scope: a library of named sets of new-site fields that pre-fill the New site form.

## What it is
- A template: `id`, `name`, `name_ar`, `enabled`, `values` (region, cluster, delivery and site scenario, site type, project phase, delivery batch, CW delivery model, overall status, sub-region, the six scope flags).
- It never carries identity or contact data: no Site ID, names, owner site, coordinates, address or survey date. It never creates a site.
- Picking a template on the New site form fills the EMPTY fields only (the untouched delivery scenario default counts as empty). The person can change everything; nothing is saved until they save the draft, and the draft goes through the same `site_new_clean` validation, L1 entry and L2 approval as any new site (migration 0070 path, reused unchanged).

## Settings and defaults
- Settings > Data > Site templates (System Admin or `admin.settings` edit; reason, If-Match, audited `site_templates_update`). Setting key `site.templates`.
- Seeded EMPTY: with no template the form shows no template list, so behaviour is unchanged until an admin adds one.
- Every template's values are checked with the existing `site_new_clean_core` (the form's own rules), so a saved template cannot hold a value the form would refuse.

## Parts
- DB: `site_templates_json()`, `site_templates_options()` (enabled only), `admin_save_site_templates()`; no table.
- API: `GET/PUT /settings/site-templates`, `GET /site-templates` (any signed-in user; values are not private).
- Web: `SiteTemplates.tsx` (Settings), the template picker in `NewSite.tsx`, mocks, i18n en/ar.
- Independent of FT-19 (shared record templates, 4260) and FT-21 (task templates, 4261): naming `*_templates`, same pattern (admin-managed setting, pre-fill only).

## Tests
`apps/api/test/site-templates.test.ts` (DB), `apps/web/src/pages/settings/SiteTemplates.test.tsx`.

Key guard: the setting site.templates is protected by settings_guarded_keys triggers (INSERT, UPDATE, DELETE), so the application role cannot write it around the validating writer. Covered by a test.
