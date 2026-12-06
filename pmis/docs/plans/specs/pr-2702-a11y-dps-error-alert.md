# PR 2702: feat(web): one page shell for Settings: breadcrumbs, description, anchors, sticky Save/Discard (SL-2)

Status: built in this draft PR (branch `a11y/dps-error-alert`). CI is the gate; the writer of this note ran nothing locally.
Type: Behavior change (API and/or web code).

## What it does
- a11y: announce the DailyPlanSettings load failure with role=alert (stacked on #2205)
- feat(web): Capacity planning on the shared settings bar (SL-2 batch 4)
- SL-2: PM schedules, goals and expiry radar use the shell bar (batch 3)
- SL-2: threads, interface and daily-plan pages use the shell bar (batch 2)
- SL-2: seven single-card Settings pages use the shell Save/Discard bar (batch 1)
- SL-2: wire MediaGeoSettingsCard into the shell bar
- SL-2: bar Save honours page validation and custom captions
- SL-2 rollout: shell bar on interface settings (home screen and display extras cards keep own saves)
- SL-2 rollout: shell bar on PM schedules
- SL-2 rollout: shell bar on notification policy (personal and escalation cards keep own saves)

## Where it changes
Web screens and components:
- `apps/web/src/pages/settings/ArchiveSettings.tsx`
- `apps/web/src/pages/settings/CapacitySettings.tsx`
- `apps/web/src/pages/settings/CommentThreadsSettings.tsx`
- `apps/web/src/pages/settings/CompanyDocumentTypes.tsx`
- `apps/web/src/pages/settings/CompanyOnboardingItems.tsx`
- `apps/web/src/pages/settings/ContractorPerfThresholds.tsx`
- `apps/web/src/pages/settings/ContractorRules.tsx`
- `apps/web/src/pages/settings/DailyPlanSettings.tsx`
- `apps/web/src/pages/settings/DataQuality.tsx`
- `apps/web/src/pages/settings/DeriveRules.tsx`
- and 17 more

API code:
- none

Migrations:
- none

## Contract and settings
Routes added to the contract: none.
Setting or catalogue keys seen in the diff: `as.save`, `common.cancel`, `common.loading`, `common.save`, `nav.admin.settings`, `settings.audited`, `settings.shell_anchors`, `settings.shell_crumbs`.

## Language
New EN keys: 4. New AR keys: 4.

## Tests
- `apps/web/src/pages/masterImport.test.tsx`
- `apps/web/src/pages/settings/settingsShell.test.tsx`
- `apps/web/src/pages/teamScopeMatch.test.tsx`

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.
