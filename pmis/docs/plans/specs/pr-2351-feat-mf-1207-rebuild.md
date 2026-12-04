# PR 2351: feat(reports): send the company score text to company contacts (m166, migration 1113)

Status: built in this draft PR (branch `feat/mf-1207-rebuild`). CI is the gate; the writer of this note ran nothing locally.
Type: Behavior change (API and/or web code).

## What it does
- Strip carried base migrations and feature content (carried by #1840 + #2799 migrations 1871/4121-4124; close-candidate)
- Revert "Personal API tokens: read-only tokens on chosen scopes with an end date"
- Revert "Hide the security settings pages from view-only roles with a per-role allow-list"
- Revert "rls-allowlist: api_tokens entry for the 0890 table (guard coverage)"
- Dashboard pipeline: animated flow style (defaults unchanged)
- Make the upload-policy test retry once on a version race
- Fix two code-scanning alerts (settings gear label, doc script integrity)
- rls-allowlist: api_tokens entry for the 0890 table (guard coverage)
- Add a row-level security coverage guard to CI
- Hide the security settings pages from view-only roles with a per-role allow-list

## Where it changes
Web screens and components:
- `apps/web/src/components/CompanyScoreCard.tsx`
- `apps/web/src/components/ScreenSettingsLink.tsx`
- `apps/web/src/components/SendReportToContact.tsx`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/dashboardPipelineFlow.css`
- `apps/web/src/pages/dashboardPipelineStyles.tsx`
- `apps/web/src/pages/settings/AlertRules.tsx`
- `apps/web/src/pages/settings/ApiTokens.tsx`
- `apps/web/src/pages/settings/DashboardSettings.tsx`
- `apps/web/src/pages/settings/ReportContactsSettings.tsx`
- and 3 more

API code:
- `apps/api/src/access/access.service.ts`
- `apps/api/src/app.module.ts`
- `apps/api/src/auth/api-token-auth.service.ts`
- `apps/api/src/auth/auth.types.ts`
- `apps/api/src/auth/session.guard.ts`
- `apps/api/src/auth/session.service.ts`
- `apps/api/src/auth/token-routes.ts`
- `apps/api/src/common/problem.ts`
- `apps/api/src/contractors/report-contacts.controller.ts`
- `apps/api/src/contractors/report-contacts.service.ts`
- and 16 more

Migrations:
- `apps/api/prisma/migrations/0890_api_tokens/migration.sql`
- `apps/api/prisma/migrations/0893_security_settings_role_access/migration.sql`
- `apps/api/prisma/migrations/1113_report_company_contacts/migration.sql`
- `apps/api/prisma/migrations/1114_report_contact_attachments/migration.sql`
- `apps/api/prisma/migrations/1365_dash_default_widths/migration.sql`
- `apps/api/prisma/migrations/1368_alert_auto_snag/migration.sql`
- and 9 more

## Contract and settings
Routes added to the contract: none.
Setting or catalogue keys seen in the diff: none.

## Language
New EN keys: 0. New AR keys: 0.

## Tests
- `apps/api/test/alert-rules.test.ts`
- `apps/api/test/api-tokens.test.ts`
- `apps/api/test/dash-default-widths.test.ts`
- `apps/api/test/ops-limits.test.ts`
- `apps/api/test/report-contacts.test.ts`
- `apps/api/test/rls-guard-tool.test.ts`
- `apps/api/test/settings-screens-api.test.ts`
- `apps/api/test/smtp-attachment.test.ts`
- and 11 more

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.
