# G-8: Settings screen for the training check (a)

## Spec
Row G-8 (decG8): assigning a task to a person without valid training shows a warning first; a full block is a Settings switch, OFF by default. The check and the setting `training.assignment` came with 1147 (on the lead hand-over). This change adds the Settings screen and its writer.

## Change
- Migration 2001 (mirror `db/sql/2000_training_assignment_settings.sql`): `training_assignment_json()` (reader) and `admin_save_training_assignment(warn, block, required_types, reason, version)` (admin.settings edit for all regions, reason, If-Match, required types must be TrainingType codes, one audit row `training_assignment_update`). EXECUTE to `pmis_app` only, like `admin_save_forecast_window`.
- API: `GET`/`PUT /settings/training-assignment`; openapi 0.15.2001; types in `schema.d.ts`.
- Web: Settings > Workflow > Training check (warn, block, required types; reason on save); EN/AR; mocks.

## Not changed
No new table, no new permission key, no policy or role change. Defaults stay warn on, block OFF, Induction: behaviour is unchanged until an administrator saves.

## Checks
Not run locally (no PostgreSQL or node_modules in the build sandbox). Web test `trainingAssignment.test.tsx` and API test `training-assignment-check.test.ts` run on CI. Stacked on #969 (needs migration 1133/1147 and `training_assignment_settings()`).
