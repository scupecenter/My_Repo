# N-094: Slack and Teams chat webhooks on outbound destinations

Spec note for PR #1812, extracted from the diff against its base branch (`feat/site-map-link`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: N-094: Slack and Teams chat webhooks on outbound destinations
- Base branch: `feat/site-map-link`
- Size: 15 files changed, 146 insertions(+), 18 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- hooks.slack.com

## Strings added (key names)
- en (5): kind_slack, kind_teams, format_slack, format_teams, format_signed
- ar (5): kind_slack, kind_teams, format_slack, format_teams, format_signed

## Tests added
- works out the format from the kind and the host (`apps/api/test/outbound-chat.test.ts`)
- adds format to every destination of an overview (`apps/api/test/outbound-chat.test.ts`)
- the message is the product name, the kind and the title, on one line, at most 300 characters of title (`apps/api/test/outbound-chat.test.ts`)
- refuses a URL on another host, then lists the Slack destination with its format and the host only (`apps/web/src/pages/settings/outboundSettings.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/integrations/outbound.schema.ts`
- `apps/api/src/integrations/outbound.service.ts`
- `apps/web/src/api/outbound.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/settings/OutboundSettings.tsx`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/outbound-chat.test.ts`
- `apps/web/src/pages/settings/outboundSettings.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-04-pr1812-n-094.md`
- `docs/customer/outbound-chat.md`
