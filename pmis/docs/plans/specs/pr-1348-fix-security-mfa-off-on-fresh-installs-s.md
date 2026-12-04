# fix(security): MFA off on fresh installs, Settings link to self-enrolment

Spec note for PR #1348, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: fix(security): MFA off on fresh installs, Settings link to self-enrolment
- Base branch: `main`
- Size: 33 files changed, 1512 insertions(+), 192 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 0908_mfa_admins.sql, 908_mfa_admins.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET / (`apps/api/src/settings/mfa-admins.controller.ts`)
- PUT / (`apps/api/src/settings/mfa-admins.controller.ts`)

## Contract paths added
- /settings/mfa-admins

## Schema models added
- none

## Settings keys referenced
- mfaadmins.title
- mfaadmins.note
- mfaadmins.self_enrol
- mfaadmins.enabled
- seclocks.in_force
- mfaadmins.enabled_note
- mfaadmins.global_note
- seclocks.updated
- mfaadmins.never
- seclocks.readonly
- common.save
- ui.guard_settings
- settings.audited
- mfaadmins.confirm
- locks.on
- locks.off

## Strings added (key names)
- en (170): link_failed, expand, step_role, step_role_note, step_profile, step_profile_note, step_scope, step_scope_note, step_result, step_result_note, pick_person, pick_module, any_region, section_sla_scope-flags, section_security_mfa, index_security, section_security_explain, section_security_review, section_security_viewlog, title, body, cta, dismiss, csv, note
- ar (170): link_failed, expand, step_role, step_role_note, step_profile, step_profile_note, step_scope, step_scope_note, step_result, step_result_note, pick_person, pick_module, any_region, section_sla_scope-flags, section_security_mfa, index_security, section_security_explain, section_security_review, section_security_viewlog, title, body, cta, dismiss, csv, note

## Tests added
- MfaBanner (`apps/web/src/components/MfaBanner.test.tsx`)
- shows for an admin with two-factor off, linking to the profile (`apps/web/src/components/MfaBanner.test.tsx`)
- is hidden when two-factor is on, unknown, or the user is not an admin (`apps/web/src/components/MfaBanner.test.tsx`)
- can be dismissed and stays dismissed for that user only (`apps/web/src/components/MfaBanner.test.tsx`)
- Settings, Two-factor for administrators (`apps/web/src/pages/settings/mfaAdmins.test.tsx`)
- shows the switch off, turns it on with a reason after the step-up, shows it in force, and turns it off again (`apps/web/src/pages/settings/mfaAdmins.test.tsx`)
- while on, a System Admin without two-factor cannot sign in with a password alone (401 mfa_required) (`apps/web/src/pages/settings/mfaAdmins.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/0908_mfa_admins/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/settings/mfa-admins.controller.ts`
- `apps/api/src/settings/mfa-admins.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/settings.ts`
- `apps/web/src/components/MfaBanner.tsx`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.auth.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/mocks/settingsData.ts`
- `apps/web/src/pages/settings/MfaAdmins.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
- `contracts/openapi.yaml`
- `db/sql/0908_mfa_admins.sql`
- `db/sql/908_mfa_admins.sql`
- `infra/RUNBOOK.md`
- `tools/install/install-ubuntu.sh`
- `tools/install/reset-two-factor.sh`
- `tools/install/test-mfa-default.sh`
Tests:
- `apps/web/src/components/MfaBanner.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/mfaAdmins.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-mfa-admins.md`
- `docs/changelog-fragments/2026-11-30-admin-mfa-banner.md`
- `docs/changelog-fragments/2026-11-30-mfa-off-default.md`
- `docs/customer/security-options.md`
- `docs/spec/mfa-admins.md`
