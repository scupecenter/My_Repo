# PR 2224: DS-4 stage 1: Button, StatusChip and Toolbar primitives

Status: built in this draft PR (branch `feat/ds4-rollout-p4c`). CI is the gate; the writer of this note ran nothing locally.
Type: Behavior change (API and/or web code).

## What it does
- DS-4 rollout batch 5: Chooser disabled/invalid/inputId and the P4cPanels link pickers
- DS-4 rollout batch 4: seven more data-driven selects to Combobox
- DS-4 rollout batch 3: data-driven pickers (regions, sites, registers, fields, templates, log filters) to Combobox
- DS-4 rollout batch 2: AlertRules, ColumnDialog, StudioAddColumn selects to Combobox
- DS-4 rollout batch 1: Warehouse data-driven selects to Combobox
- DS-4 stage 2b: the one Chooser; Combobox and PeoplePicker call it
- Switch on the per-row on/off flags in Settings tables
- Keep the four security settings screens out of the Switch rollout
- DS-4 stage 2a: Switch on every Settings on/off option (83 on 45 screens)
- DS-4 stage 2a: Switch, Input, Badge; Switch on Settings register rules

## Where it changes
Web screens and components:
- `apps/web/src/components/AssignTemplates.tsx`
- `apps/web/src/components/ColumnDialog.tsx`
- `apps/web/src/components/Combobox.tsx`
- `apps/web/src/components/Comments.tsx`
- `apps/web/src/components/OrgDialog.tsx`
- `apps/web/src/components/P4cPanels.tsx`
- `apps/web/src/components/PeoplePicker.tsx`
- `apps/web/src/components/SiteDocuments.tsx`
- `apps/web/src/components/logs/LogFilters.tsx`
- `apps/web/src/components/ui/Badge.tsx`
- and 72 more

API code:
- none

Migrations:
- none

## Contract and settings
Routes added to the contract: none.
Setting or catalogue keys seen in the diff: `availability.label`, `availability.note`, `cal.tentative`, `custreg.multiple`, `custreg.site_scoped`, `dhs.badge`, `docs.lib.active`, `docs.lib.blocks_send`.

## Language
New EN keys: 4. New AR keys: 4.

## Tests
- `apps/web/src/components/recordLinkSelect.test.tsx`
- `apps/web/src/components/ui/chooser.test.tsx`
- `apps/web/src/components/ui/stage2.test.tsx`
- `apps/web/src/components/ui/ui.test.tsx`
- `apps/web/src/pages/CompaniesOnboarding.test.tsx`
- `apps/web/src/pages/assignTemplates.test.tsx`
- `apps/web/src/pages/linkColumn.test.tsx`
- `apps/web/src/pages/logs/logs.test.tsx`
- and 13 more

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.
