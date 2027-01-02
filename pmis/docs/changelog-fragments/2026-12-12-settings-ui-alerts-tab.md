## 2026-12-12 (SettingsUI-4c): "Alerts" tab, unified switch rows
**Change.** In Settings > Alerts, on/off switches became unified `SwitchRow` rows: notifications policy (enablement and calendar follow), comment threads, mail policy, alert rules (draft, enablement and locking), and outbound sending. Each section shows its save model. Values, saving, reason and audit do not change. The "modified" badge and reset button do not appear here because the default value for these settings comes from the server and has not been exposed to the front end yet; that is added when it is exposed.

**Excluded with reason.** Channel and column cells in the policy matrix, working days and mail kinds are checkboxes inside tables or groups, so they stay squares.
