# PMO settings digest write doors (migration 99978)

- The weekly PMO settings digest (C2-6) saves its settings and sends its
  notifications through audited definer doors
  (`pmo_settings_digest_save`, `pmo_settings_digest_notify`); direct
  application-role writes to the settings and notifications tables stay
  refused. A board member may only add themselves to the opt-outs,
  enforced in the door against the stored row.
- `GET /settings/changes` now parses `exclude_mine=false` as false.
