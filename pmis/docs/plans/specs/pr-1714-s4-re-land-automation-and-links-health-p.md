# S4 re-land: Automation and links health page (of #1060, migration 1762)

Spec note for PR #1714, extracted from the diff against its base branch (`feat/l3-link-health`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: S4 re-land: Automation and links health page (of #1060, migration 1762)
- Base branch: `feat/l3-link-health`
- Size: 25 files changed, 711 insertions(+), 68 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1762_automation_links_health.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET / (`apps/api/src/registers/automation-health.controller.ts`)

## Contract paths added
- /settings/automation-health

## Schema models added
- none

## Settings keys referenced
- ah.saved
- ah.title
- ah.note
- ah.links_title
- ah.links_empty
- ah.with_value
- ah.orphans
- ah.clean
- ah.voided
- ah.empty
- ah.enforce_blocked
- ah.enforce_tip
- ah.enforce
- ah.fix
- ah.rules_title
- ah.rules_open
- ah.rules_empty
- ah.rule_pending
- ah.enforce_off_title
- ah.enforce_on_title

## Strings added (key names)
- en (31): section_data_automation, title, note, card_links, card_orphans, card_empty, card_rules, card_enforced, links_title, links_empty, with_value, orphans, clean, voided, empty, enforce, enforce_tip, enforce_blocked, fix, rules_title, rules_open, rules_empty, rule_ok, rule_disabled, rule_link_missing
- ar (31): section_data_automation, title, note, card_links, card_orphans, card_empty, card_rules, card_enforced, links_title, links_empty, with_value, orphans, clean, voided, empty, enforce, enforce_tip, enforce_blocked, fix, rules_title, rules_open, rules_empty, rule_ok, rule_disabled, rule_link_missing

## Tests added
- automation and links health (migration 1762) (`apps/api/test/automation-health.test.ts`)
- answers for a System Admin with links, rules and a summary (`apps/api/test/automation-health.test.ts`)
- refuses to switch a link with a broken record to enforce, and allows it once the record is fixed (`apps/api/test/automation-health.test.ts`)
- automation and links health (${c.locale}) (`apps/web/e2e/automation-health.spec.ts`)
- AutomationHealth (S4) (`apps/web/src/pages/settings/AutomationHealth.test.tsx`)
- shows the cards, a broken link with a one-click open, and keeps Enforce off for a link that is not clean (`apps/web/src/pages/settings/AutomationHealth.test.tsx`)
- switches Enforce on for a clean link with a reason, through the link catalogue (`apps/web/src/pages/settings/AutomationHealth.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1762_automation_links_health/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/registers/automation-health.controller.ts`
- `apps/api/src/registers/automation-health.schema.ts`
- `apps/api/src/registers/automation-health.service.ts`
- `apps/web/src/api/automationHealth.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.registerLinks.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/AutomationHealth.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1762_automation_links_health.sql`
Tests:
- `apps/api/test/automation-health.test.ts`
- `apps/web/e2e/automation-health.spec.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/AutomationHealth.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-automation-links-health.md`
- `docs/customer/README.md`
- `docs/customer/automation-links-health.md`
- `docs/reference/relations-map.md`
