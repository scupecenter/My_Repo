# F-3: the baseline writer (2026-12-05)

Joint review 2026-12-05. `baseline_versions` and `baseline_entries` (0001) had no product writer: every grant was SELECT-only and the
`baseline` permission module (0013) had no API or screen behind it. PR #950's variance capture (migration 1440) needs approved versions to
exist. This change adds the writer.

## 1. Database (migration 4126, mirror `db/sql/4126_baseline_writer.sql`)

- Doors, all `SECURITY DEFINER`, owner `pmis_definer`, PUBLIC revoked; the five API doors executable by `pmis_app`, the three cores by the
  definer only. No direct table grants.
  - `baseline_version_create(label, reason)`: gate `baseline.edit` (all regions). Creates a draft **seeded from the plan in force** (the
    entries of the latest approved version). Audit `baseline_version_create`.
  - `baseline_entry_save(version, site, milestone, date, reason)`: gate `baseline.edit`; a region-filtered delegation writes only the sites
    of its regions (`app_actor_region_filter` against the site's region, like the other config writers). Upsert per
    `(version, site, milestone)`. Audit `baseline_entry_save`.
  - `baseline_version_approve(version, reason)`: gate `baseline.edit` for all regions (a version spans regions). Draft -> approved, the
    version in force -> superseded. Audit `baseline_version_approve`.
  - Readers `baseline_versions_json()` / `baseline_version_json(id)`: gate `baseline.view`.
- Cores `bl_version_create_core`, `bl_entry_core`, `bl_version_approve_core` carry the rules so the Master import apply uses them without a
  second gate (the apply is its own gate).
- **The milestone order rule** (mapping.csv line 22, "must follow previous milestone baseline"): within one version and site, a saved
  baseline date may not be before the nearest previous milestone's saved date (`before_previous_milestone`) nor after the nearest next
  milestone's saved date (`after_next_milestone`). Both directions are checked. Entries are edited while the version is a draft only.
- `mi_apply_run` is re-stated from its latest definition (0155) with marked 4126 changes: the Master columns whose owner is `baseline`
  (today only column U, the Site Release Date -> milestone MS1, resolved per the site's own workflow) are collected during the row loop and
  written into **one draft version per apply**. A row that breaks the milestone order of its site is skipped with its code in the outcome
  under the `baseline` key; the rest of the apply is unaffected. An import never approves.
- `db/sql/app_grants.sql`: `baseline_versions` and `baseline_entries` keep SELECT (the site page, Site Master and the dashboard read them)
  and lose INSERT/UPDATE/DELETE/TRUNCATE: writes go through the doors only.

## 2. API and contract (0.15.4126)

- `GET` / `POST /settings/baseline/versions`, `GET /settings/baseline/versions/{version_id}`,
  `PUT /settings/baseline/versions/{version_id}/entries`, `POST /settings/baseline/versions/{version_id}/approve`
  (`BaselineController` / `BaselineService`, zod-parsed, `access.requireAdmin('baseline', ...)`, the doors re-check in the database).
- Web types regenerated from the contract.

## 3. Web (Settings > Workflow > Baseline)

- `pages/settings/Baseline.tsx`: version list (status chip for the version in force), create dialog (name + reason), entries of the
  selected version (editable dates while a draft, per-row reason dialog), approve dialog. EN and AR strings, MSW mocks, screen test
  `baselineSettings.test.tsx`. Works on phones: card sections and tables scroll horizontally like the other settings screens.

## 4. Integration note for PR #950 (variance capture)

#950's capture trigger (migration 1440) is INVOKER and fires on the `baseline_versions` status change to `approved`, which
`baseline_version_approve` performs as `pmis_definer`; the snapshot rows are therefore inserted by `pmis_definer`. Migration 4126 carries a
guarded grant (`IF to_regclass('public.baseline_variance_snapshots') IS NOT NULL THEN GRANT SELECT, INSERT ... TO pmis_definer`), so when
#950 lands first the approve works at once; when 4126 lands first, **#950 must carry the same grant** (flagged on its review). The row
policy `baseline_variance_snapshot_region` passes for `pmis_definer` because the role is BYPASSRLS (`db/sql/002_region_rls.sql`), and the
guard trigger admits the capture insert (`pg_trigger_depth() >= 2`). Capture rows appear only for approvals made after #950 merges; nothing
is backfilled.

## 5. Tests

- API `test/baseline-writer.test.ts`: draft seeding, both directions of the order rule, approve and supersede, draft-only editing, audit
  rows, the module gate (403 for a user without the delegation).
- Web `pages/settings/baselineSettings.test.tsx`: create, save an entry through the reason dialog, approve.

No table, column, permission key, role or RLS change. New rules apply to new writes only; existing rows are untouched.
