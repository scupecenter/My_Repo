# Training mode banner (N-095, part 1)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

**Reading to confirm with the owner.** The request only said "training mode". This is the small, safe reading: a banner. If a real training sandbox is wanted, that is a separate, larger decision.

## What it does
Settings, Data, Training mode (System Admin only). A switch shows a "Training mode" banner at the top of every screen for everyone signed in, with an optional text in English and Arabic (empty text shows the built-in wording). Off by default.

## What it does not do
No separate data set, no change to mail or notifications, no change to any permission or workflow. It is a banner.

## How
- Setting ui.training_mode (guarded, like the operational limits), functions training_mode_state, training_mode_public and admin_set_training_mode.
- GET and PUT /settings/training-mode. Everyone signed in reads; a System Admin writes with a reason, a step-up and If-Match. Audited as training_mode_update with before and after.
- No new table, so no reset or RLS change; the setting lives in the existing settings table.

## Tests
Web (TrainingMode.test.tsx), API (training-mode.test.ts), browser e2e training-mode.spec.ts (EN, AR, 390px phone).

## Follow-up (no migration)
The owner confirmed banner only, no separate database. The banner is now a bold full-width strip that says this is the live system and what is saved is real. A Training pill stays in the sticky top bar. A System Admin sees a link to the existing switch (Settings > Data > Training mode), which is the show/hide toggle. Default text is replaced; custom EN/AR text still wins. Tests: TrainingMode.test.tsx, training-mode.spec.ts.

## Done (verified 2026-12-09)

- 0829_training_mode + mirror db/sql/829
- training_mode_state, training_mode_public, admin_set_training_mode in the migration
- ops/training-mode.service.ts and training-mode.controller.ts
