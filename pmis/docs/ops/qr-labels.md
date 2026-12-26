# QR labels (Master item 178, migration 999685)

Printable QR labels with an opaque token, over the current surfaces only. **Off by default**:
Settings > Registers > QR labels (System Admin, reason, step-up, If-Match, audited) holds the
switch `qr.labels` (`enabled=false`, `entities`, `label_size`, `include_name`,
`allow_offline_scan_cache`). While it is off no label button shows and every QR door refuses.

- **Entities (real current surfaces):** sites; warehouse lots (`wh_movement_lots`) and serials
  (`warehouse_serials`); `tools_equipment`, `as_built` and `deliverables` register records;
  vehicles (`car_dispatcher` vehicle records). No parallel surface, and nothing in
  `api/src/labels` (personal labels stay separate).
- **Token:** opaque and non-sequential (64 hex chars), auto-generated on first print
  (`POST /qr-labels/ensure`; a duplicate ensure returns the same active label and creates
  nothing). One active label per entity. Rotate (`POST /qr-labels/{id}/rotate`) and revoke
  (`POST /qr-labels/{id}/revoke`) take effect immediately: the old code opens nothing from
  that moment. The token is stored only in the definer-only `qr_labels` table so an
  authorised reprint shows the same code; it is never in the scan log, audit or Outbox.
- **Printing:** individual and batch (`POST /qr-labels/print-batch`, 1–200 items, sheet /
  PDF sheet / thermal 58 / thermal 80). The web draws each QR with the existing `qrcode`
  component; PDF is the browser print-to-PDF of the same sheet. There is no server QR
  encoder and no new dependency was added, so the document/PDF engine does not render the
  QR itself (named gap). A label carries the code and, only when `include_name` is on, the
  display name. Price and sensitive fields are never read or printed.
- **Scanning (web and mobile):** the label opens `/qr/<token>` inside the signed-in shell
  (a signed-out phone signs in first). `POST /qr-labels/resolve` grants nothing by itself:
  a signed-in actor, a matching `project_id`, project membership and the entity module
  view right in its region decide in the database (FORCE RLS, definer doors only).
  Denied, revoked and unknown tokens answer one uniform 403 and reveal no name, code or
  project. Every attempt is a `qr_scan_log` row (allowed / denied / revoked / unknown,
  source web / mobile / offline), an audit row, and an Outbox event (source `qr_labels`,
  identifiers only). The camera `ScanButton` and hardware scanners read the same address.
- **Contractor (999688):** a record assigned to an external party (`external_party_id`)
  proves the party identity itself through the merged contractors portal (12730):
  a portal-bound account resolving it must pass `portal_member_gate` for that party
  (portal on, active member of that party, party active, company not suspended; any
  external identity bound to the account must agree). That proof replaces the old
  module-edit substitute and the module-view/project-membership checks a contractor
  account does not hold; the matching `project_id` is still required. A member of
  another party, a suspended member, or the portal switched off fails closed, even
  with the module edit right. Edit actions (ensure/rotate/revoke/scans) still need
  the module edit right and project membership for everyone — party membership alone
  never grants them. An internal account keeps the module right for the action plus
  project membership; viewing an assigned record no longer needs edit. An external
  scan of an assigned record needs QR labels **and** the portal enabled.
- **Offline cache:** only when `allow_offline_scan_cache` is on, the device keeps the last
  allowed code and name — never the token.
- **Grants (complete):** `pmis_definer` SELECT/INSERT/UPDATE on `qr_labels`,
  SELECT/INSERT on `qr_scan_log`, EXECUTE on the doors; `pmis_reset_owner` SELECT/DELETE
  on both (project data, deleted by a data reset); `sham_app`/`pmis_app` EXECUTE on the
  doors only, no table grant. No grant on `settings` is added. This migration drops no
  trigger.
- **Relation to #1530:** that carrier (dirty, base not main) had the guarded `qr.labels`
  idea, a label button and scan-to-open for tools/warehouse only, with no token, rotate,
  revoke, scan log or batch print, a `DROP TRIGGER` and an undisclosed settings grant.
  This carrier keeps the guarded-setting and button ideas, reworked on current main, and
  does not merge or close #1530.
