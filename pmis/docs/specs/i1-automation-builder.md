# I-1 Automation builder: design and staged plan (2026-12-05)

Status: spec only (docs PR). Source: registers best-practice review 2026-12-05, gap I-1 (and G-C10, folded in here). Nothing in this PR changes code or data.

## 1. The gap
Monday, ClickUp, Asana, Jira and Airtable let an admin build "when X happens, if Y, do Z" rules without code. Here the pieces exist but are separate and mostly opt-in or empty:
- `link_triggers` (migration 0629): per declared register link, copy a date or list field to the linked record. It only PROPOSES (`link_trigger_proposals`); a holder makes the new version. Off by default, no seeded rows.
- `alert_rules` (341): two kinds (`weekly_status_missing`, `record_idle`), audience, EN/AR templates, in-app only. No seeded rows.
- `pm.schedules` (261): create DRAFTS only, a person presses "Create draft".
- Derive rules (`/settings/derive-rules`), register link fills, register-to-task auto-close: automatic on data entry, fixed list.
G-C10: all three automation tables start empty, so out of the box nothing is automatic beyond the derive and auto-close machinery.

## 2. Principles (kept from the existing design)
1. An automation never writes an approved record in place. Its strongest action is a proposal or a draft that a person with the right and the Matrix role confirms. Approval chains, grants and RLS stay the only gate.
2. Every automation is a Settings row: switchable (enabled flag), versioned (If-Match), audited with a reason, EN/AR labels on every field (`label_ar`), admin-only to edit. No new right or role; a new permission key would be a separate owner decision.
3. Dry run first: every rule has a preview that shows what it would do and writes nothing (as `link_trigger_preview`).
4. Seeded rules ship OFF unless the owner confirms the behaviour (same as GECOL and HLC order warnings).
5. Additive migrations only, one fire log per rule (idempotent: a rule fires once per record and period key, as `alert_rule_fires`).

## 3. Model: one rule = trigger + conditions + actions
Table `automation_rules` (stage 1), reusing the engines above as action back ends rather than replacing them.

| Part | Stage 1 values | Reuse |
|---|---|---|
| Trigger | record state changed to (submitted, in_review, approved, returned); a date field reached (n days before or after); record idle n working days; weekly status missing | `record_idle`, `weekly_status_missing` kinds of alert_rules; the daily job |
| Conditions | register, record type, region, a field equals or is in a list (the same filter grammar as saved views, compiled server-side on the register whitelist) | `FilterCatalogService` |
| Action | (a) notify a Matrix role, a group or the record's ball holder (in-app, EN/AR template with the existing placeholders); (b) propose a field copy to a linked record; (c) create a PM draft | alert_rules templates; `link_triggers`; `pm.schedules` drafts |

Not in stage 1: writing field values directly, sending mail (an admin lists the kind in `mail.notification_kinds` as today), calling outside services.

## 4. Staged build (migrations in 4200-4249, next free from 4207, scanned before each push)
- Stage 0 (docs, this PR): spec and decisions below.
- Stage 1: `automation_rules` plus fire log, reader and admin writer with preview, the daily job reads it; the two alert kinds and link_triggers appear in the same Settings list (read through, not migrated). Settings > Automations list and a form with trigger, conditions, action.
- Stage 2: record-level "Automations" tab (which rules touched this record), seeded OFF starter rules for the owner to review (G-C10): late approval reminder to the ball holder, idle record reminder, HLC and GECOL date-copy proposals on the declared links.
- Stage 3: more triggers (field changed to value, new version created) and the PM draft action with a schedule; template library the admin can copy.

## 5. Decisions needed from the owner (picks given)
1. Proposal-only actions in stage 1: pick YES (matches the existing link trigger rule that nothing is written in place).
2. Starter rules ship OFF: pick YES.
3. Who may edit automations: System Admin only, as the other Settings writers (pick). A delegate right would need a new permission key, which is out of scope here.
4. Notify-by-mail: stay opt-in through `mail.notification_kinds` (pick).

## 6. Risks
Notification noise (mitigated by the fire log, one fire per record and period, and the preview), rules that overlap (list shows which rules match a record), performance of the daily job (batched per rule, indexed on state and date fields).
