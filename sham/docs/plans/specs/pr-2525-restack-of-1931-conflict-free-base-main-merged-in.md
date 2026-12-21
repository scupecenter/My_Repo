# Restack of #1931: conflict-free (base main merged in)

Spec note for PR #2525, written from the diff of its own commits (not already on main or on its base branch `main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: Restack of #1931: conflict-free (base main merged in)
- Head branch: `restack/1931`; base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Own commits: 2
  - ba85fc5a1f N-136: list the weather paths in the hybrid-mode list test
  - 7854d9ef4b Fix red CI: drop unused _auth param (API lint), wire UnsavedGuard in WeatherSettings (Decision 11)

## Files
API:
- `apps/api/src/weather/weather.controller.ts`
- `apps/api/src/weather/weather.service.ts`

Web:
- `apps/web/src/pages/settings/WeatherSettings.tsx`

Database:
- none

Tests:
- `apps/web/src/pages/localSignIn.test.tsx`

Docs:
- none

Other:
- none

## Not done
- Anything not listed in the files above. No behaviour beyond the diff is specified here.
- Open questions the PR does not settle are for the owner to add under this heading.
