# C-04: naming sweep - design and reference docs, guard extension at live path (supersedes #1495 #1496)

Spec note for PR #1773, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: C-04: naming sweep - design and reference docs, guard extension at live path (supersedes #1495 #1496)
- Base branch: `main`
- Size: 172 files changed, 1307 insertions(+), 471 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 4731_ui_product_name.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /product-name (`apps/api/src/settings/settings-screens.controller.ts`)
- PUT /product-name (`apps/api/src/settings/settings-screens.controller.ts`)

## Contract paths added
- /settings/product-name

## Schema models added
- none

## Settings keys referenced
- common.save
- common.cancel
- ui.guard_settings
- settings.audited

## Strings added (key names)
- en (31): name, title, scope_note, intro, make_warning, login_body, codes_file_header, rule_master, warn_column_not_owned_one, warn_column_not_owned_other, t_you_are_exempt_from_the_gsdn_workspace_mfa_requirement, subtitle, rule_nothing, rule_pmis_files, summary, kind_missing_in_pmis, reason_site_not_in_pmis, create_sites, create_sites_hint_one, create_sites_hint_other, create_sites_none, reason_site_not_in_pmis_hint, role_hint, privacy, by_rule
- ar (13): name, title, intro, login_body, codes_file_header, t_you_are_exempt_from_the_gsdn_workspace_mfa_requirement, by_rule, note, field, hint, updated, read_only, footer

## Tests added
- shows a conditional document only when its rule applies, and lets Data Entry declare one PMIS cannot judge (`apps/api/test/documents.test.ts`)
- 0155: create the sites that are not in PMIS from the Master (`apps/api/test/master-create-sites.test.ts`)
- identifies the file by its sheets and headers, compares every cell with PMIS, writes nothing, keeps the original and logs the use (`apps/api/test/master-import.test.ts`)
- stages the Master sheet as one batch per stream and each register sheet as its own, grouped; each follows its own flow; warnings for what PMIS does not own (`apps/api/test/templates-master.test.ts`)
- names the issuer "PMIS", SHA1, 6 digits and 30 seconds (`apps/api/test/totp.test.ts`)
- shows the creation phase of a background apply with its progress, and the "Not in PMIS" rows name the option (`apps/web/src/pages/masterCreateSites.test.tsx`)
- product name setting (4731) (`apps/web/src/pages/productName.test.tsx`)
- shows PMIS by default and an admin saves a new name with a reason (If-Match) (`apps/web/src/pages/productName.test.tsx`)
- refuses a bad name with a field error and a user without the right reads it only (`apps/web/src/pages/productName.test.tsx`)
- a user without the right reads it only (`apps/web/src/pages/productName.test.tsx`)
- lists a gate opened by the rule (contract 0.15.43) as made by PMIS, with no person, and offers its revert (`apps/web/src/pages/siteAdminEdit.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/package.json`
- `apps/api/prisma/migrations/4731_ui_product_name/migration.sql`
- `apps/api/prisma/schema.prisma`
- `apps/api/src/assignments/assignments.service.ts`
- `apps/api/src/auth/auth.service.ts`
- `apps/api/src/auth/password-reset.service.ts`
- `apps/api/src/auth/totp.ts`
- `apps/api/src/calendar/calendar.service.ts`
- `apps/api/src/common/problem.ts`
- `apps/api/src/config/config.ts`
- `apps/api/src/contractors/company-onboarding.service.ts`
- `apps/api/src/daily-plan/daily-plan.service.ts`
- `apps/api/src/dashboard/dashboard.service.ts`
- `apps/api/src/documents/documents.service.ts`
- `apps/api/src/documents/rules.ts`
- `apps/api/src/documents/storage.service.ts`
- `apps/api/src/exports/master-export.service.ts`
- `apps/api/src/exports/master-layout.ts`
- `apps/api/src/exports/weekly-pack.service.ts`
- `apps/api/src/invitations/invitations.service.ts`
- `apps/api/src/logs/activity-workbook.ts`
- `apps/api/src/logs/logs.service.ts`
- `apps/api/src/mail/mail.controller.ts`
- `apps/api/src/mail/mail.service.ts`
- `apps/api/src/main.ts`
- `apps/api/src/master-import/master-import.service.ts`
- `apps/api/src/master-import/register-maps/as_built.csv`
- `apps/api/src/master-import/register-maps/index.csv`
- `apps/api/src/master-import/register-maps/procurement.csv`
- `apps/api/src/master-import/register-maps/rf_design.csv`
- `apps/api/src/master-import/register-sheets.ts`
- `apps/api/src/me/me.service.ts`
- `apps/api/src/me/profile.service.ts`
- `apps/api/src/registers/structure-proposals.service.ts`
- `apps/api/src/security/new-device.service.ts`
- `apps/api/src/security/passkeys.service.ts`
- `apps/api/src/settings/settings-screens.controller.ts`
- `apps/api/src/settings/settings-screens.service.ts`
- `apps/api/src/templates/import.service.ts`
- `apps/api/src/templates/templates.service.ts`
- `apps/api/src/templates/xlsx-guard.ts`
- `apps/api/src/users/users.service.ts`
- `apps/api/src/workflow/ics.ts`
- `apps/api/src/workflow/my-work.service.ts`
- `apps/web/index.html`
- `apps/web/public/manifest.webmanifest`
- `apps/web/public/sw.js`
- `apps/web/src/api/masterImport.ts`
- `apps/web/src/api/productName.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/types.ts`
- `apps/web/src/components/SiteMap.tsx`
- `apps/web/src/components/TemplateUploadDialog.tsx`
- `apps/web/src/components/UploadResult.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/echarts.ts`
- `apps/web/src/lib/libya.ts`
- `apps/web/src/lib/notificationTitle.ts`
- and 70 more
Tests:
- `apps/api/test/calendar-feed.test.ts`
- `apps/api/test/dashboard.test.ts`
- `apps/api/test/documents.test.ts`
- `apps/api/test/gate-moved-past.test.ts`
- `apps/api/test/historical-gates-dates.test.ts`
- `apps/api/test/historical-manual-ms.test.ts`
- `apps/api/test/historical-no-source.test.ts`
- `apps/api/test/login-page.test.ts`
- `apps/api/test/mail.test.ts`
- `apps/api/test/master-create-sites.test.ts`
- `apps/api/test/master-import-na.test.ts`
- `apps/api/test/master-import.test.ts`
- `apps/api/test/moved-past-site-rfi.test.ts`
- `apps/api/test/my-work-ics.test.ts`
- `apps/api/test/passkeys.test.ts`
- `apps/api/test/templates-master.test.ts`
- `apps/api/test/templates-p3.test.ts`
- `apps/api/test/totp.test.ts`
- `apps/api/test/two-factor.test.ts`
- `apps/api/test/upload-async.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/masterCreateSites.test.tsx`
- `apps/web/src/pages/productName.test.tsx`
- `apps/web/src/pages/siteAdminEdit.test.tsx`
- `apps/web/src/pages/twoFactor.test.tsx`
- `apps/web/src/pages/warehouseP7.test.tsx`
- `docs/reference/legacy-dashboard/test/gen_test.py`
- `tests/db-security/cases/B1_p3.sql`
- `tests/db-security/cases/E13_master_create_sites.sql`
- `tests/db-security/cases/E3_gate_moved_past_no_microwave.sql`
- `tests/db-security/cases/E6_moved_past_site_rfi.sql`
- `tests/db-security/run.mjs`
- `tests/ops/reset-project-data.test.mjs`
- `tools/capacity-sizer/tests/check.mjs`
Docs:
- `docs/changelog-fragments/2026-12-01-c04-neutral-comments-apps.md`
- `docs/changelog-fragments/2026-12-01-c04-neutral-comments-tools.md`
- `docs/changelog-fragments/2026-12-01-c04-neutral-guard.md`
- `docs/changelog-fragments/2026-12-02-c04-neutral-design-docs.md`
- `docs/reference/legacy-dashboard/GSDN_Dashboard.html`
- `docs/reference/legacy-dashboard/README.md`
- `docs/reference/legacy-dashboard/src/app.js`
- `docs/reference/legacy-dashboard/src/shell.html`
- `docs/reference/legacy-dashboard/test/gen_test.py`
