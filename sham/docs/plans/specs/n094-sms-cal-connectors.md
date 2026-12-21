# N-094 (SMS + calendar): the connector registers and their master switches (migration 3830)

## Scope

- Two new global registers, editable like every register (list, form, two approval levels, template, export):
  - `sms_connectors`: one row per SMS gateway (C-068): provider (`SmsProvider`: twilio, infobip, generic_http), display name, endpoint URL, sender ID, per-row enabled, remark.
  - `calendar_connectors`: one row per Google/Outlook calendar link (C-070): provider (`CalProvider`: google, outlook), account email, calendar ID, direction (`CalDirection`: export, import, two_way), content (`CalContent`: planned_work, leave, milestones), per-row enabled, remark.
- Secrets are never stored: `auth_env` on each row names the environment variable holding the token; the token itself stays in ops.
- The master switches: settings `connector_sms` and `connector_calendar`, both `{"enabled": false}` in the seed (owner decision 2026-12-02: N-094 with all connectors, locked by default).
- Templates `TPL-SMS-CONNECTORS` and `TPL-CAL-CONNECTORS`; nav entries under Registers; data-reset parts for both registers.

## Excluded this PR (named follow-ups)

- The send path (actually sending an SMS) and the sync path (actually reading or writing a calendar). Both touch external services and wait for their own decision; turning a switch on today changes no behaviour.
- The Settings switch screen for the two settings (the settings registry read exists; the panel is the same follow-up as the other switches).
- The other N-094 connectors (C-066 chat connectors, C-067 email-in, C-069 SSO) are separate rows.

## Applies / does not apply

- Applies to: the configuration of SMS and calendar connectors as register rows, with approval, audit, export and data-reset coverage like every register.
- Does not apply to: any message delivery, any calendar read or write, mail (mail.policy, 0364, unchanged), push, and the outbound webhooks (unchanged). No grant, role, permission or RLS change; the Matrix rows are empty in the seed.

## Rollout

Additive migration; nothing existing changes. The lists are editable in Settings > Dropdown lists. Register links work once declared in Settings > Register links. The data reset carries both registers as project parts (same class as the Approval Limits register, 3820).
