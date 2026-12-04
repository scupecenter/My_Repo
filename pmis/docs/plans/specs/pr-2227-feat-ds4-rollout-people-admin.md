# PR 2227: DS-4 stage 1: Button, StatusChip and Toolbar primitives

Status: built in this draft PR (branch `feat/ds4-rollout-people-admin`). CI is the gate; the writer of this note ran nothing locally.
Type: Behavior change (API and/or web code).

## What it does
- DS-4 rollout (people/admin pages): Button and StatusChip on absence, groups, users, user detail, profile, online now, inbox, messages, status updates, intake review
- DS-4 stage 2b: the one Chooser; Combobox and PeoplePicker call it
- Switch on the per-row on/off flags in Settings tables
- Keep the four security settings screens out of the Switch rollout
- DS-4 stage 2a: Switch on every Settings on/off option (83 on 45 screens)
- DS-4 stage 2a: Switch, Input, Badge; Switch on Settings register rules
- DS-4 stage 1: Button, StatusChip and Toolbar primitives

## Where it changes
Web screens and components:
- `apps/web/src/components/Combobox.tsx`
- `apps/web/src/components/PeoplePicker.tsx`
- `apps/web/src/components/ui/Badge.tsx`
- `apps/web/src/components/ui/Button.tsx`
- `apps/web/src/components/ui/Chooser.tsx`
- `apps/web/src/components/ui/Input.tsx`
- `apps/web/src/components/ui/StatusChip.tsx`
- `apps/web/src/components/ui/Switch.tsx`
- `apps/web/src/components/ui/Toolbar.tsx`
- `apps/web/src/components/ui/index.ts`
- and 61 more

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
- `apps/web/src/components/ui/chooser.test.tsx`
- `apps/web/src/components/ui/stage2.test.tsx`
- `apps/web/src/components/ui/ui.test.tsx`

## Not covered
Owner decisions and defaults are those in the code and the PR description. Nothing here replaces CI.
