# Settings redesign: where each piece applies

Status of the redesign on every Settings tab. Updated with each Settings UI PR.

| Piece | Where | Status |
|---|---|---|
| Shared components (toast tones, banner, switch, changed badge, reset, save bar, countdown) | all | PR 1 |
| Switch look for every setting checkbox | every tab except Security; table row pickers keep the square box | this PR |
| Confirmation choices (show confirmations, countdown length), saved on the server | Screens > Interface | PR 2, 2b |
| Countdown on high-risk dialogs | Data reset run, permanent user purge | PR 3 |
| Changed badge and per-row reset, save bar with review list, section banners | one PR per tab, in this order: Screens, Alerts, Workflow, SLA, Registers, Documents, Data, Identity | Screens tab: done in this PR for all on/off rows (changed badge and reset). Save bar with review list and section banners: not yet. Alerts, Registers, Documents, Data, Identity: badge and reset on the on/off rows that map to a settings key, reading the shipped value from GET /settings/defaults (notifications.policy, comments.threads, mail.policy, integrations.outbound_enabled, gecol.order_warnings, documents.marks, templates.change_notice, ui.training_mode, ui.identity; ux9-gaps branch). Rows that edit their own entities (alert rules, link triggers, custom registers, lists, number sequences, derive rules, document library types, the holiday tentative flag) have no shipped default and show none. Structure policy: the pre-first-save blob is an empty object, so no field default is knowable from the audit log. |

## Explicitly not suitable

| Place | Reason |
|---|---|
| Security tab (staff visibility, retention, DLP, locks, limits, alerts, support, guests, new device, passkeys) | The redesign does not touch security settings or the sign-in mechanism. The frame opts out of the switch look. |
| Checkboxes inside table rows (row pickers, bulk select) | They select rows, they are not settings. They keep the square box. |
| Radio groups with two or more named options | A switch is on/off only. They stay radios. |
| Workflow editor canvas (Studio) | It is an editor with its own undo and publish step, not a list of settings. |
| Data reset and imports run buttons | They are actions, not settings. They get the countdown (high-risk) or a normal confirmation. |

## Outside Settings (phase 5)

| Place | Status |
|---|---|
| Label assign and unassign on a record | Toast with Undo (does the opposite change) |
| My profile: fields owned by the administrator | Shared yellow banner |
| Historical load: approve directly | Shared yellow banner |
| Approve and reject on records | Not suitable: no reverse action on the server, and delaying the action would change what approval means |
| Maintenance message and frozen screen | Not suitable: part of the sign-in screen, which this work does not touch |

## Layout (phase 6)

| Piece | Status |
|---|---|
| Grouped sidebar (Core, Experience, Administration) with section counts, search on top, key "/" | Done |
| Start page (variant B): large search, starred sections, changed by others this week, recently changed | Done |
| "What do you want to change?" strip (variant C) on the start page | Done |
| Cards with live values (variant A) on a page per group | Done for sections whose value is a short fact (Field mode, Map, Data hub, Finance hub, Interface); the others show the where-used line |
| Dot on a sidebar item and "Changed" badge on a card when the section differs from the shipped default | Done for the interface-seed sections (Dashboard, Field mode, Map, Data hub, Finance hub, Interface) and, through the read-only `GET /settings/defaults` (migration 1391, same permission as the existing settings reads, default = the first audit row's `before` per key), for every section whose save writes a keyed setting: Screens (dashboard, goals, tables, daily plan, pm-schedules, login page, interface), Alerts (policy, threads, mail, outbound, access requests), Workflow (freeze, idle, board), SLA (calendar), Registers (recycle, contractors, order warnings, derive, team scope), Documents (forms, archive, media), Data (imports, historical, export, structure, quality, reset, training), and the Identity tab. A setting never saved, or changed by a migration without an audit row, is not listed. The remaining sections show no dot, each for one of three reasons: they save to their own table with their own audit entity, not a keyed setting (Studio, register columns and lists and custom registers, SLA rule sets, weight sets, the issue-task map, number sequences, document types, template mappings, alert rules and the automation centre, link triggers); they only read (start checklist, counts, config changes, system health, matrix coverage and simulate, document search index); or they hold a personal choice with no organization default (records view, motion, push subscriptions). The Security tab stays out by decision |
| Sticky save bar, Review list with the old and new value of each control, reason once, one "N settings saved" toast, unsaved banner, the page's own Save button hidden while the bar shows | Done on every Settings page that keeps a draft and saves it (they all register with the unsaved-changes guard; 11 pages were added to it in this change). Not on the Security tab. The review reads the page's controls (switches, radio groups, selects, inputs); rows added, removed or moved are listed as the page's name |
| Not draft-and-save, so no bar (own dialog or own action, with reason): alert-rule editor, export schedules, issue-task map, SLA task exceptions, weight sets, Rules (two forms), Document marks (own reason box) | Unsuitable: each save is one dialog action, not a draft of the page |
| Usage-count "popular" list | Not done on purpose (needs usage counting, not approved) |
