# SL-2: Dashboard cards in the shared Save bar

Gap: the SL-2 rollout left multi-card routes (dashboard, 8 cards) on per-card buttons. The multi-card bar store (rollout part 1) shows one row per card, so the cards can opt in.

Scope: DashCompareAllSettings, DashDefaultFilterSettings, DashKeyboardSettings, DashPrintSettings call `useSettingsPageBar` with their own `id` and `enabled: can`. Outside the shell the buttons stay. Each Save keeps its test id and its audited reason dialog.

Not in scope: security, permission and access screens; instant-save pages; multi-dialog pages (Calendar, Identity, Imports, SlaRules, DashboardSettings); remaining cards, listed as follow-ups. No new rights, stored values or API changes.
