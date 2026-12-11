# Central registry of high-risk actions (C2-8)

- **Table:** `high_risk_actions` (migration 10380). One row per action: `action_key` (e.g. `settings.data_reset`),
  `risk_level` (`high` | `critical`), `countdown_seconds` (per row), `confirm_required`, `reason_required`,
  `step_up_required`, `title_en`, `title_ar`. The countdown default is per level (high 5 s, critical 10 s), not
  one duration for every action.
- **Endpoints:** `GET /settings/high-risk-actions` (view on `admin.settings`), `PUT /settings/high-risk-actions`
  (edit on `admin.settings` + System Admin, reason required, audited `high_risk_action_update`),
  `DELETE /settings/high-risk-actions/:action_key?reason=` (same doors, audited `high_risk_action_delete`).
  Removing a row returns the action to the plain confirm.
- **Component:** `useCountdownConfirm()` (`apps/web/src/components/CountdownConfirm.tsx`). A call site names
  only the action key; the level, the seconds and whether a reason is required all come from the registry. An
  action with no registry row runs at once with the plain confirm. While the countdown runs the confirm button
  stays disabled and shows the seconds left. The step-up itself, where the registry asks for one, stays the
  action's own — this component never performs a step-up.
- **Management page:** Settings > Data > High-risk actions (System Admin only, `data/high-risk` section).
  Table of rows + add/edit form + remove (with a reason each way). Every change writes one audit row.
- **Seed:** the destructive flows that exist on main — `settings.data_reset` (critical, 10 s, reason + step-up),
  `registers.record_void` (high, 5 s, reason), `settings.dlp_publish` (high, 5 s, reason + step-up),
  `users.user_delete` (critical, 10 s, reason + step-up). No `highRisk` flag and no `CountdownConfirm` exist on
  main (verified: zero hits), so there was no call site to migrate the seed from; the seed is built from the
  flows themselves. The API test fails when a seeded key is missing from the insert.
- **First adopter (not rewired here):** the data-reset flow (`DataReset.tsx`) already asks for a typed
  confirmation phrase through its own `ConfirmDialog`. Replacing that dialog with `useCountdownConfirm()` is a
  small, separate change to that screen and is not done blind in this PR; the hook and the registry row
  (`settings.data_reset`) are ready for it.
- **Rule:** a high-risk action with no registry row is a bug, not a silent plain confirm — the test above is the
  guard. Changing the registry never triggers any action by itself except the audit row.
