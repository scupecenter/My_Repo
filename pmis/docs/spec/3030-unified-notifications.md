# feat(notifications): one shared notification engine (ENG-24, 3030, contract TBD)

Status: DRAFT (audit + interface published; implementation waves land on this branch). Product: Telecom Site Delivery Workspace.

## Read-only audit of every current implementation (2026-12-02, main ff90cb373, max migration 1629)

### A. Engine side (already shared; kept and reused)
1. `notifications` table (0001) + bell API (`notifications.controller/service`, `notification-personal.*`) + web `NotificationPanel`.
2. Row triggers (every insert passes them): `z_notifications_user_gate` BEFORE INSERT (0583: personal prefs, mandatory kinds, 10-min dedupe, decision log `notification_decisions`), `z_mail_on_notification` AFTER INSERT (0055: governed mail fan-out), `notifications_outbound` AFTER INSERT (0613: webhooks, off by default).
3. Policy layer: `admin_set_notification_policy` (0145), `notif_policy_tick`/`notifications_policy_fanout`/`notifications_policy_gate` (0530), digest frequency (1007), escalation (1008: `notif_escalation_tick/get/set/targets`), personal layer (0583: prefs/snooze/test doors), Settings > Notifications page.
4. `notify()` (1097): a generic fan-out insert. **Zero callers anywhere: dead code.** Re-implemented over the engine here.

### B. Named producer functions (19; each hand-rolls recipients, suppression, dedupe, link, and which of task_id/region_id/module_key it sets)
| Function | Latest def | Owns its INSERT | Distinct behavior to carry over |
|---|---|---|---|
| reg_notify | 0093 | yes | HDA quiet suppression (0093); link /registers/<key>/records/<id> |
| reg_notify_admins | 0019 | via reg_notify | system-admin loop, no deleted_at filter |
| wf_notify | 0129 | yes | HDA quiet + hist_quiet suppression; task_id + /tasks/<id> |
| wf_notify_admins | 0015 | via wf_notify | system-admin loop, no deleted_at filter |
| qc_notify | 0047 | yes | link /sites/<site>?tab=snags&snag=<id> |
| qc_notify_level | 0056 | via qc_notify | holders-or-admins fan-out, LIMIT 20, except-actor |
| alert_rule_notify | 0342 | yes | fire log dedupe (alert_rule_fires), localized title/body (locale), audience types, module_key |
| x_notify_watchers | 0040 | yes | watchers of site/record, x_user_can_read scope check |
| sla_escalation_notify | 0165 | yes | kind+task dedupe, escalation-role recipients, region_id + module_key |
| media_notify_new_photo / export_ready / tick | 0472 | yes (3) | gallery cfg switches, watchers/scope, kind+title+repeat-window dedupe |
| expiry_radar_notify | 1450 | yes | lead tiers, overdue step, reminder suffix, kind+title dedupe, matrix/responsible recipients, warehouse branch |
| field_trip_issued_notify / field_trip_letter_notify | 0824 / 0825 | via reg_notify | seeding/HDA guards, engineer+requester pair |
| template_change_notify | 0367 | yes | template diff counts, kind+title dedupe, entry holders |
| data_reset_cooloff_notify | 0372 | yes | FOR UPDATE claim, cooloff_notified_at, no channel column set |
| rsn_notify_absence | 0140 | yes | lead resolution + admins fallback, actor exclusion |
| proc_hlc_ready_notify | 0174 | via reg_notify | entry holders, actor exclusion |
| me_notify_admins | 0143 | yes | needs the notification id for the mail dedupe key; always-mails; advisory lock; own audit row |
| ss_notify_region_move | 0072 | yes | reassign-grant recipients + admins fallback, region_id + module_key, own audit row |
| levels_conversion_notify | 0054 | via reg_notify/wf_notify | notified_at claim, people.old_reviewers+entry_people |
| modules_no_grants_notify | 0702 | yes | kind+module dedupe, localized (ar/en) |
| approval_digest_notify | 0362 | yes | per-register stale days, kind+title dedupe, cell eligibility |
| daily_digest_notify | 0714 | yes | 24h counts by kind groups, ball-in-court count, kind+title dedupe, module_key |
| weekly_digest_notify | 0166 | yes | Sunday only, scope reach, SLA colours, kind+title dedupe, module_key |

### C. Door functions with an inline INSERT INTO notifications (38)
access_request_decide (0873), admin_data_reset_request (0146), admin_set_notification_policy (0145), admin_structure_proposal_create/decide (0560), auth_device_mail_alert (1512), cal_tentative_reminders (0018), company_documents_daily_alerts (0745), contractors_daily_alerts (0068), data_reset_dry_run (0152), data_reset_state_json (0154), dp_tick (0149), idm_decide_email_change / idm_decide_phone_change (0066), idm_request_email_change (0044), idm_request_phone_change / idm_security_notice (0058), idm_set_mfa_exempt (0143), imp_admin_approve_finish (0087), imp_decide_batch (0041), imp_decide_register_finish / imp_decide_stream_finish (0075), imp_decide_site_batch (0070), imp_decide_site_finish (0074), imp_decide_stream_batch (0051), link_triggers_run (0629), log_ctx (0069), mail_mark (0055), me_request_access (0873), notif_escalation_tick (1008), notif_my_test (0583), notif_policy_tick + notifications_policy_fanout (0530), sec_alert_raise (0045), sec_alert_raise_at (0055), site_draft_decide / site_draft_notify_l2 (0070), struct_require (0562).

### D. Web surfaces
NotificationPanel (bell), NotificationPrefsSection, NotificationEscalationCard, NotificationPersonalCard, Settings > Notifications (policy UI), per-user prefs.

## Design (waves land on this branch before un-draft)

- Setting `notifications.module` = `{"version": 0, "enabled": false}`, guarded like every guarded key; only `admin_set_notifications_module` writes it (System Admin, reason, step-up, If-Match, audit). **OFF by default; while OFF every path behaves exactly as before.**
- One emission engine every producer delegates its final write to:
  - `notify_emit(p_recipients uuid[], p_kind text, p_title text, p_body text DEFAULT NULL, p_link text DEFAULT NULL, p_task uuid DEFAULT NULL, p_region integer DEFAULT NULL, p_module text DEFAULT NULL, p_dedupe text DEFAULT 'none', p_dedupe_window interval DEFAULT NULL) RETURNS integer`. Dedupe modes replicate every existing variant: `none`, `title` (user+kind+title), `title_window` (+ within the window), `task` (user+kind+task), `module` (user+kind+module_key). The row triggers (gate/mail/outbound) keep their role untouched.
  - `notify_one(...) RETURNS uuid`: the single-recipient form returning the notification id (NULL when the user gate blocks the row), for me_notify_admins' mail dedupe key.
  - `notify_admin_ids() RETURNS SETOF uuid`: the one canonical system-admin resolution (active, not break-glass, not deleted). Callers whose current query omits the deleted_at filter keep their own query while OFF and get the canonical set while ON; the difference (deleted admins stop being notified) is documented here and in the PR.
  - `notify()` (1097) re-implemented as a thin wrapper over `notify_emit` (its event-kind validation and task link kept), so exactly one engine remains.
- Module ON adds exactly one rule, and it never drops a message (owner decision 2026-12-02): a kind missing from `notif_catalogue()` is logged loudly (System Log, level error) AND still delivered; the catalogue is completed for the existing kinds in the producer waves. Every emit carries the module/region/task columns its producer supplied (no widening of who sees what).
- Producers are re-emitted with their INSERT replaced by `notify_emit` parameter-mapped to the identical rows (waves: W1 engine+setting 3030; W2 registers/workflow/qc; W3 media/expiry/template/digests; W4 the 38 inline doors; W5 Settings UI + contract + tests + docs). Each wave carries old-vs-new SQL equality tests (fixtures: same inputs, same notifications rows).
- Nothing is dropped: every suppression (HDA quiet, seeding, historical), every dedupe variant, every localized string, every fallback (admins when nobody holds a level) is carried over as listed in table B.
- No new table, no new permission key, no grant widening. `notify_emit`/`notify_one` are internal (owned by `pmis_definer`, not granted to `pmis_app`); producers and the setting doors keep their current grants.
- The identity writers (`idm_*`, owner `pmis_identity_owner`) call the engine from the W4 door patches, so `pmis_identity_owner` holds EXECUTE on `notify_emit` and `notify_one` (the same pattern as `log_setting` and `wf_err` in 044/054). `pmis_app` still has neither. Without it the two-factor, email-change and phone-change doors answered `permission denied for function notify_emit`.

## Build notes (waves W4/W5, migrations 3033-3035)

- 3033: 21 doors with inline VALUES inserts patched via pg_get_functiondef anchors (repo rule 3). `idm_set_mfa_exempt` and `notif_my_test` keep their row id through `notify_one`. The latest-definition check included schema-qualified re-definitions (`0069` re-defines `idm_request_email_change`; the INSERT text is byte-identical, so the anchor holds).
- 3034/3035: recipient-set INSERT SELECTs become `notify_emit` over `array_agg` of the same query; ROW_COUNT producers (`notif_policy_tick` x4, `notif_escalation_tick`) become per-row `notify_one` counted with FILTER; producer-side NOT EXISTS dedupe stays in the queries. `notifications_policy_fanout` (trigger) emits through the engine under its existing recursion guard.
- Verified no patch needed: `imp_decide_batch` (0087, dispatcher), `imp_decide_site_batch` (0074) and `imp_decide_stream_batch` (0075) delegate to the *_finish functions patched in 3033; `data_reset_dry_run` (0370) and `data_reset_state_json` (0154) write no notifications; `log_ctx` is a SQL one-liner (the 0069 INSERT belongs to `idm_request_email_change`); `sec_alert_raise` (0055) delegates to `sec_alert_raise_at` (patched); `struct_require` (0562) is a patcher, not a producer. The live `admin_data_reset_request` is the 7-argument chain 0154 -> 0370 -> 0371 -> 0372; the notification INSERT of 0154 survives it untouched.
- W5: `GET/PUT /settings/notifications-module`; the reader is gated on `admin.settings` view through `notif_require_reader()` (same rule as the policy reader); contract 0.15.3030; Settings > Alerts > Policy module card (en+ar); API tests `apps/api/test/eng24-notifications.test.ts` and the web test `NotificationsModule.test.tsx`.
