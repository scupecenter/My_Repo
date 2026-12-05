# N-134: What-if schedule simulation

Spec note for PR #1933, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: N-134: What-if schedule simulation
- Base branch: `main`
- Size: 29 files changed, 2182 insertions(+), 10 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 2680_what_if_switch.sql, 2681_what_if_scenarios.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- POST /run (`apps/api/src/what-if/what-if.controller.ts`)
- GET /scenarios (`apps/api/src/what-if/what-if.controller.ts`)
- POST /scenarios (`apps/api/src/what-if/what-if.controller.ts`)
- GET /scenarios/:id (`apps/api/src/what-if/what-if.controller.ts`)
- PUT /scenarios/:id (`apps/api/src/what-if/what-if.controller.ts`)
- DELETE /scenarios/:id (`apps/api/src/what-if/what-if.controller.ts`)

## Contract paths added
- /what-if/run
- /what-if/scenarios
- /what-if/scenarios/{scenario_id}

## Schema models added
- none

## Settings keys referenced
- ui.wi_title
- ui.wi_note
- ui.wi_enabled

## Strings added (key names)
- en (3): wi_title, wi_note, wi_enabled
- ar (3): wi_title, wi_note, wi_enabled

## Tests added
- what-if simulation (`apps/api/test/what-if.test.ts`)
- is off by default, simulates without writing, scopes by region and keeps saved scenarios (`apps/api/test/what-if.test.ts`)
- WhatIfPanel (N-134) (`apps/web/src/components/WhatIfPanel.test.tsx`)
- renders nothing while the switch is off (`apps/web/src/components/WhatIfPanel.test.tsx`)
- adds a supply delay, simulates and shows the effect on the end date (`apps/web/src/components/WhatIfPanel.test.tsx`)
- rejects out-of-range input before calling the server and saves a named scenario (`apps/web/src/components/WhatIfPanel.test.tsx`)
- hides the save and hide controls for a reader (`apps/web/src/components/WhatIfPanel.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/2680_what_if_switch/migration.sql`
- `apps/api/prisma/migrations/2681_what_if_scenarios/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/what-if/what-if.controller.ts`
- `apps/api/src/what-if/what-if.service.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/api/x.ts`
- `apps/web/src/components/WhatIfPanel.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/handlers.x.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/Workload.tsx`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/2680_what_if_switch.sql`
- `db/sql/2681_what_if_scenarios.sql`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/api/test/what-if.test.ts`
- `apps/web/src/components/WhatIfPanel.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-what-if-simulation.md`
- `docs/ops/data-reset.md`
- `docs/reference/relations-map.md`
- `docs/specs/n134-what-if-simulation.md`
