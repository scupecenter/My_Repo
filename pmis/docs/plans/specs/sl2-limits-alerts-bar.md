# SL-2: Ops limits and alert rules on the Settings shell bar

Gap items from the #887 builder list: OpsLimits (skipped as security-adjacent) and AlertSettings. Both are single-form routes with one audited Save, so they fit the sticky bar rule.

## Scope

- `pages/settings/OpsLimits.tsx` (Security > Limits, `/admin/settings/security/limits`) and `pages/settings/AlertSettings.tsx` (Security > Alerts, `/admin/settings/security/alerts`) opt into `useSettingsPageBar`.
- Each file splits into a loading wrapper plus a form component (the GecolOrderWarnings pattern) so the hook runs after data loads.
- Test ids `oplimits-save` and `rules-save` move to the bar's Save; outside the shell each page keeps its own Save button, so standalone renders are unchanged.
- OpsLimits passes `enabled: !ro`: a read-only user gets no bar.

## Unchanged (security behavior)

- The audited reason dialog (`FormDialog`), the step-up on save, the alert-weakening warning (`weakens`, `alert_settings_weakened`), the UnsavedGuard conditions, the read-only mode, the saved values and the optimistic version checks.
- No grant, RLS, permission key, role, contract or migration change. Layout only.

## Tests

`pages/settings/sl2OpsAlerts.test.tsx`: one Save per page and it sits in the bar; Discard restores the typed limit and the severity floor; the bar Save opens the reason dialog; the weakening warning still appears. The existing `opsLimits.test.tsx` and `AlertRules.test.tsx` run against the bar through the kept test ids.
