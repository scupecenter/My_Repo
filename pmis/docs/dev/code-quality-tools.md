# Code quality tools

Four review tools beside the dependency graph (`dependency-graph.md`): the
graph shows how modules relate; these show what is dead, duplicated,
inconsistent or risky inside them.

- **Knip** — unused files, exports, types and dependencies (API and web).
- **jscpd** — copy-pasted clones across the API and web source trees; a clone
  is two owners for one rule, so the fix is one shared owner, not two edits.
- **Spectral** — the OpenAPI contract (`pmis/contracts/openapi.yaml`):
  route and operation consistency for every consumer of the contract.
- **SonarQube Community** — bugs, vulnerabilities, code smells, complexity
  and duplication, run weekly and on manual dispatch as a temporary server
  inside the CI job, with no account and no stored secret. A temporary
  server has no history, so it reports the whole tree each time and is a
  measurement, not a merge gate.

Configuration, versions and the ratchet plan live in
`pmis/tools/quality/README.md`. CI is `.github/workflows/quality-tools.yml`;
each run publishes the counts on the run page and uploads the full reports
as artifacts. Findings are classified before any fix: a true finding is
fixed in its owning carrier or recorded as a numbered item; a false finding
is fixed in the tool configuration (entry points, ignores) with the reason
written next to it. Baselines only shrink.

## jscpd exclusions and wave 1 (TOOLS4-FIND-20261215-02)

- `**/mocks/**` is ignored: the web mock handlers are test doubles that
  deliberately mirror API responses and each other (14 of the 262 clones
  measured 2026-12-15); unifying them with product code would couple the
  test doubles to the implementation they stand in for. Generated code,
  `dist`, `node_modules`, tests/specs and the generated
  `pmis/apps/web/src/api/schema.d.ts` were already ignored for the same
  reason. Every other clone is a true finding: one shared owner, no
  exclusion.
- Wave 1 unified the largest true family first: the seven persisted
  ai-design48 surface services now extend one
  `Design48SurfaceService` base (`surface.service.ts`) and keep only
  their constants and dispatch; the inbound receiver's duplicated
  authentication (JSON and file receivers) is one `authenticate` owner
  with the original check order and reject reasons; the login-page
  signed-in and public DTOs share one `LoginPageRenderFields` owner.
  Remaining clones stay numbered in the Master item and are unified
  family by family in their owning carriers; the baseline only shrinks.

- Wave 2 unified the next families, largest first: the report-library
  and report-template helpers exist once in the API module and the web
  re-exports them (the Vite dev server may read those pure modules, and
  the link-url and ui-pref-options owners beside them); the initiation
  resource/quality/communications slices share one core in
  `common/initiation.ts` (settings, governed AI-draft lifecycle,
  plan verdict, role authority); the dashboard versioned-setting
  services and controllers share one base each, step-up settings
  included; governance52, qal22, wbs21, engines-hub and perf57 extend
  the same surface base over one configured persisted store, and their
  web client and surface component are one shared owner; the relations
  catalogues, register rows-settings, database-door call, company
  access, settings rules controllers and the segmented/tabs choice
  group each have one owner. No new exclusion: the count only shrinks,
  and the remaining clones stay numbered for the next waves.

## Knip exclusions (TOOLS4-KNIP-X02/X03)

Two raw Knip entries are documented exclusions, scoped to one workspace
each in `pmis/tools/quality/knip.json`; no other Knip category is excluded.

- `axe-core` (`ignoreDependencies`, web workspace only): no file imports
  `axe-core` directly. `e2e/a11y.spec.ts` and `e2e/visual-gate.spec.ts`
  run `AxeBuilder` from `@axe-core/playwright` 4.14.1, which loads
  `axe-core` as its own dependency (`~4.14.1`). The direct devDependency
  `axe-core` 4.14.1 is the deliberate exact pin beside it, keeping the
  installed engine at the reviewed version recorded in the D67 license
  exception (`pmis/docs/ops/licenses.md`, `pmis/THIRD_PARTY_NOTICES.md`);
  it is a development dependency only and is never shipped. Removing the
  pin would let the transitive engine float within the `~` range on a
  later update, away from the exact version D67 reviewed.
- `openssl` (`ignoreBinaries`, API workspace only): a system binary, not
  an npm package, so there is no dependency to declare. Production code
  (`apps/api/src/connect-mobile/signing-key.ts`) runs it by fixed absolute
  path with `execFile` and no shell, passwords on stdin only, and a plain
  error when it is absent; the test
  (`apps/api/test/connect-mobile-signing-key.test.ts`) probes
  `execFile('openssl', ['version'])` and skips when it is not installed.
  Deleting either use would remove the Android signing-key function and
  its test, not dead code.

## Spectral repair (TOOLS4-FIND-20261215-03)

Measured 2026-12-15 on `pmis/contracts/openapi.yaml`: 147 errors and 348
warnings, all true findings, none fixed by relaxing `.spectral.yaml`. The
101 parser errors, 43 of the schema errors, the path-params error and both
unused-component warnings were one cascade from 29 explicit `!!bool 'true'`
tags that Spectral's YAML parser cannot resolve; they are plain booleans
now, same values. The other 2 schema errors were the invalid `return_to`
regex (bad character range) on the login and step-up doors; the pattern
keeps its exact intended character set. Warnings: 309 operations gained a
description (their summary, verbatim), 24 operations gained tags
(`projects`, `settings`, `engines`, `exports`, `pmo`), the used-but-undefined
`pmo-baseline` and `portfolios` tags (and the new `projects` tag) are
defined in the global tag list, and 3 duplicated `ErrorCode` enum entries
were removed. `pmis/apps/web/src/api/schema.d.ts` was regenerated with
openapi-typescript 7.13.0 and matches the contract. Spectral now reports
0 errors and 0 warnings and runs as a gate (`--fail-severity warn`, the CI
step no longer swallows its exit code); a new finding fails the job.
