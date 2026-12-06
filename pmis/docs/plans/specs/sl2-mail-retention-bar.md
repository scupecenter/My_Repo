# SL-2: Mail kinds and Mail policy in the shared Save bar

Gap: two single-save Settings pages kept their own Save button. Each page is split into an outer part (loading and 403 states) and a form part that calls `useSettingsPageBar` (hooks cannot follow the early returns). Own button stays outside the shell. Save test ids and the audited reason dialog are unchanged. Retention is not converted: it is a security-tab screen and stays untouched.

Not in scope: Retention and other security and access screens; OpsLimits and AlertSettings (another package). No new rights, stored values or API changes.
