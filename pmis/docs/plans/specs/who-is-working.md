# Who is working (presence on registers)

Status (checked against main 2026-12-04): appears built, 3 of 4 identifiers and paths it names exist in the code.
Advisory only: nothing is locked, hidden or widened. No grant, role, permission, visibility or audit change. A reader sees only the display names of people on records the reader could already open.

## What it is

Excel-Online-style co-authoring visibility for the registers. A register list shows an avatar stack of the people who currently have a record of that register open for editing. Hovering or focusing an avatar shows a card with the person's name, the record they are on, since when, and an Away mark when they have been idle. Choosing the card (or the avatar) is Go to location: it opens that record's drawer. The record drawer keeps its existing "... is editing this record" notice (0.15.246) and gains the Away mark.

## Where it comes from

- The heartbeat and storage of 0.15.246 (migration 0345, `record_edit_presence`): one row per user and edited entity, refreshed every 30 seconds, stale after 2 minutes, removed at once when the editor closes. No second signal, no new table for the roster.
- b1 adds one read: `edit_presence_register(register_key)` - the fresh editors of the register's records, each with the record they have open (id and label) and since when. It applies the same register read right and region scope as the register list itself, server-side; a record the caller may not open does not appear.
- Away: the editor's own session activity (the same real-activity signal and presence window as Online now, default 5 minutes). Heartbeats are timer traffic and never count as activity.

## Settings

Settings > Screens > Interface gains a card with one switch per surface (`ui.features.presence`: `registers` for the avatar stack on register lists, `record` for the notice in the record drawer), both default ON (the feature is an explicit owner request). Saving asks for a reason and is recorded like every interface setting. Display only; the underlying heartbeat is unchanged either way.

## Inventory (apply / skip)

- Register lists (built-in and custom registers): APPLY (b2). The avatar stack sits in the list toolbar.
- Register record drawer: APPLY (b2). The existing notice stays; it gains the Away mark and the avatar of each other editor.
- Task drawer: SKIP for the roster. Tasks are not registers; the existing task editing notice (kind `task`) stays as it is.
- Dashboard, Media, Forms, site documents, other lists: SKIP. No roster there in this feature.
- Field-level "Editing <field>" (the Excel "<cell>" granularity): LATER phase. The b1 read does not carry a field; adding it is a ping parameter and a hover line, its own batch after this one lands.

## Rollout

- b1 (API): migration (additive; `edit_presence_register` plus the in-place `ui.features` patch of the `presence` section, same mechanism as 1371), contract bump (roster endpoint `GET /presence/editing/register`, the `presence` section on `UiFeatures`/`UiFeaturesPatch`), API tests.
- b2 (web): the avatar stack + hover card + Go to location on register lists; the drawer notice gains avatars and Away; vitest + Playwright EN/AR.
- b3 (web): the Settings > Screens > Interface card; vitest + Playwright EN/AR.

Each batch is its own PR, stacked; each PR marks its spec rows built.

## Tests

- b1: the roster returns only records the caller may read (region scope, register read right); stale rows never appear; the `presence` section validates (unknown key, non-boolean) and seeds on.
- b2: avatars list the editors, hover card shows record + since + Away, Go to location opens the record drawer, switch off hides the stack; EN and AR, RTL.
- b3: default-on switches, save with reason and If-Match, read-only without the right, switch off hides the feature; EN and AR.

## Status

- 2026-12-01: the field-level phase delivered (migration 1381, contract 0.15.1381): the ping carries an optional `field`, a register grid cell edit (the grid layout's inline editor) sends it, the roster and record-level reads return it, and the register hover card shows it as an Editing line with the field label. A drawer edit stays whole-record (null). No permission change.
