# SL-2: Mail kinds, Mail policy and Retention in the shared Save bar

Gap: three single-save Settings pages kept their own Save button. Each page is split into an outer part (loading and 403 states) and a form part that calls `useSettingsPageBar` (hooks cannot follow the early returns). Own button stays outside the shell. Save test ids and the audited reason dialog are unchanged. Retention keeps its reduction warning and its disabled state for invalid values.

Not in scope: security and access screens; OpsLimits and AlertSettings (another package). No new rights, stored values or API changes.
