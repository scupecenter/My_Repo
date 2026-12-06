# PR 2752: feat(web): one page shell for Settings: breadcrumbs, description, anchors, sticky Save/Discard (SL-2)

Status: built in this draft PR (branch `feat/settings-shell-catchup`). CI is the gate; the writer of this note ran nothing locally.
Type: Behavior change (API and/or web code).

## What it does
- feat(web): settings shell catch-up (SL-2) - remaining one-form pages on the shared Save/Discard bar
- feat(web): Capacity planning on the shared settings bar (SL-2 batch 4)
- SL-2: PM schedules, goals and expiry radar use the shell bar (batch 3)
- SL-2: threads, interface and daily-plan pages use the shell bar (batch 2)
- SL-2: seven single-card Settings pages use the shell Save/Discard bar (batch 1)
- test: the mapping title also appears in the Settings breadcrumb
- fix(web): SettingsShell store memo as an inline function (lint)
- feat(web): one page shell for Settings: breadcrumbs, description, anchors, sticky Save/Discard (SL-2)

## Where it changes
Web screens and components:
- `apps/web/src/pages/settings/AlertSettings.tsx`
- `apps/web/src/pages/settings/CapacitySettings.tsx`
- `apps/web/src/pages/settings/CommentThreadsSettings.tsx`
- `apps/web/src/pages/settings/DailyPlanSettings.tsx`
- `apps/web/src/pages/settings/DataHubSettings.tsx`
- `apps/web/src/pages/settings/DataQuality.tsx`
- `apps/web/src/pages/settings/DeriveRules.tsx`
- `apps/web/src/pages/settings/DisplaySettings.tsx`
- `apps/web/src/pages/settings/ExpiryRadar.tsx`
- `apps/web/src/pages/settings/FieldPwaSettings.tsx`
- and 18 more

API code:
- none

Migrations:
- none

## Contract and settings
Routes added to the contract: none.
Setting or catalogue keys seen in the diff: `common.cancel`, `common.save`, `nav.admin.settings`, `settings.shell_anchors`, `settings.shell_crumbs`, `settings.shell_discard`, `settings.shell_unsaved`, `tstd.settings_read_only`.

## Language
New EN keys: 4. New AR keys: 4.

## Tests
- `apps/web/src/pages/masterImport.test.tsx`
- `apps/web/src/pages/settings/settingsShell.test.tsx`
- `apps/web/src/pages/teamScopeMatch.test.tsx`

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.
