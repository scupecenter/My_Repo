# FR-8: the notification pipeline (migration 1097, contract 0.15.1097)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

## Scope

- One writer `notify(event, entity, entity_id, recipients, title, body, link)` for in-app notifications. It inserts the `in_app` rows; the policy gate (0530) and the personal layer (0583) — the triggers on `notifications` — still govern every insert and are unchanged. `notifications_scope` (0040) is unchanged.
- The scheduler registry: table `job_registry` lists the nine named ticks of the one scheduler loop of `jobs.service.ts` (`notification_policy`, `daily_digest`, `weekly_digest`, `sla_escalation`, `module_no_grants`, `expiry_radar`, `template_change_notice`, `approval_digest`, `contractor_alerts`). Each tick asks `job_enabled(code)` first; a missing row means ON, so an existing loop is unchanged. `calendar_year_reset`, `alert_rules` and the dashboard snapshot are platform ticks and stay outside the registry.
- The door `job_registry_json()` (every signed-in user reads; `can_edit` for a System Admin or an all-regions delegate of admin.settings) and `admin_save_job_registry(rows, reason, version)` (If-Match, audited `job_registry_update`; only `is_active` of an existing code changes — a tick is never added or deleted).
- The settings registry `settings_registry_json()` — the read-only catalogue of the settings keys for the admin.settings view.
- Web: the toggles panel at the top of Logs > Job runs.

## Excluded this PR

- The settings-registry UI panel (a follow-up; the GET exists and is mocked).
- Numbering: the numbering service already exists (doc_sequences + doc_next_number + `admin_save_doc_sequence`, migration 0053, NumberSequencesController) and is reused as is; nothing new was built.

## Applies / does not apply

- Applies to: every named notify tick of the scheduler loop (the nine in the registry).
- Does not apply to: `calendar_year_reset` and the dashboard snapshot (platform ticks), outbound mail (mail.policy, 0364, is the other channel and unchanged), and the push channel.

## Rollout

Additive migration; RLS on `job_registry` (select for all, writes through the SECURITY DEFINER door). The data reset plan keeps the registry (config). No grant, role or permission change; enforcement switches nothing off by default.
