# On-target-void policy of declared register links (R3-20)

## Goal

When a register record that another record points at through a **declared
link** is about to be voided, the link decides what happens. Each link in the
catalogue carries an `on_target_void` policy:

- `allow` — void goes ahead silently (the old behaviour).
- `warn` — the void goes ahead; the drawer tells the user how many records
  still point at the target.
- `block` — the void is refused with 409 `link_target_blocked` until the
  pointing records are moved.

Every existing and new link defaults to `warn`. A link is switched to `block`
in Settings only after the owner confirms that enforcement.

## Data

`register_links.on_target_void text NOT NULL DEFAULT 'warn'` with a CHECK
over `('allow','warn','block')`. `register_link_catalogue()` and the
catalogue save validation carry the policy. `reg_void_link_check(record)`
returns one row per active non-allow link that has live pointings at the
record (link id, register, field, policy, count).

## API

- `GET /api/registers/:key/records/:id/void-link-check` — the live pointings
  list for the record (module-readable scope). Contract `0.15.1099`.
- Void of a target of a `block` link fails 409 `link_target_blocked`.

## UI

- The void dialog shows a warn/block notice listing the pointing registers
  and counts.
- The links panel gains a "Policy" column and an edit dialog.

## Rollout

Applies to every declared link. Enforcing `block` on any link waits for the
owner's go.
