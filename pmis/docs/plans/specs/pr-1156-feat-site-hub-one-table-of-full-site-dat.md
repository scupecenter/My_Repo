# feat: Site Hub, one table of full site data with a scope filter (0997)

Spec note for PR #1156, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat: Site Hub, one table of full site data with a scope filter (0997)
- Base branch: `main`
- Migration: 0997_site_hub_defaults 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/SiteHub.tsx`
- `apps/web/src/components/SiteHubEditor.tsx`
- `apps/web/src/components/siteHub.test.tsx`
- `apps/web/src/pages/Sites.tsx`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
## Tests
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/components/siteHub.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-pr-1156.md`
