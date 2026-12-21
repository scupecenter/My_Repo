# 0.15.9658 — Settings registry: the automation keys

The automation carrier seeds `automation.orchestration` (4297: master and per-action switches,
event intake and the transactional outbox) and `automation.governance` (10930: approval
escalation/auto-approval, duplicate merge, data-quality repair, attachment quarantine release
and permission renewal, with thresholds, allowlists and caps), while main merged the central
settings registry (9639–9657). Both keys are declared once in the central registry with their
complete seed default (every switch OFF), validation, global scope, Arabic/English editor
labels, owner door (`admin_set_automation_orchestration_settings` /
`admin_set_governance_automation_settings`), the Automation flows screen and where-used
consumers, so the completeness check stays empty after the main-in union. The migration number
9658 keeps lexical order after 9639 creates `settings_registry`. No default changes, admin-set
values are untouched, and notifications stay central through `notify_emit`.
