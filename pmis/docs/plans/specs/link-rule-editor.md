# Link-rule editor in Settings (contract 0.15.4102)
Status: built in this PR, stacked on `link-rule-state-event.md` (require_upload, migration 4100). Additive. No migration: no new table, column, role, policy, permission key or grant. Every option ships off by default.

## What
The draft-rule form on the Link triggers screen (Settings, Alerts, Link triggers; admin only, the existing settings guard) is the full editor for a link rule:

- **Edit an existing rule.** Each draft rule row gets an Edit button that fills the form from the rule. Saving calls `PUT /settings/link-triggers/rules/:id`; the link (register + field) is fixed while editing and `enabled` is kept as it is unless the switch is used. Cancel clears back to the new-rule form. Create is unchanged (`POST`, a new rule starts switched off).
- **Copy map of up to 20 pairs.** The single from/to pair becomes a list of pairs (add and remove a pair, max 20, each To offers only the draft fields of the same type as its From; duplicate targets are refused by the form, and the database guard refuses them too).
- **`notice_only`.** A checkbox: the event tells the entry holders and opens no draft (0.15.3906). The row summary shows a "tells only" tag.
- **`require_upload`.** A text field for the document type code (0.15.4100, pattern `^[A-Za-z0-9_.-]{1,60}$`), disabled while notice-only is on, since a notice-only rule opens no draft. The row summary shows a "needs attachment <code>" tag.
- **The on/off switch keeps the settings.** It now saves the rule with its current `event_kind`, `to_state`, `record_type`, `map`, `daily_cap`, `notice_only` and `require_upload`; before, toggling a rule dropped `notice_only` and `require_upload` from its params.

English and Arabic wording.

## Reuse and host
The same screen, form, save hook (`useSaveLinkRule`, POST/PUT), SQL door `link_rule_save` (accepts every key since migrations 3905/3906/4100), audit, dry run and guards. `LinkRuleInput` in the contract gains `require_upload` (the API accepts it since 0.15.4100). The web schema type is extended by a manual `LinkRuleBody` type; the generated schema file is not edited. No new permission key or role: the existing settings admin guard.

## Guards (unchanged, in the database)
Entry drafts only; once per rule and record; daily cap per rule (default 50, max 200); chain depth 3; at most 5 enabled rules per register; static loop check at save; every save asks for a reason and writes an audit row. Rollback: switch the rule off.

## Not covered
- The record type list shows only when the register declares record types.
- Notice-only and require-upload together: the upload field is disabled for a notice-only rule.
