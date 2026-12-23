# Manual links, orphan proposals behind steering, absence delegation (migration 9919)

- Manual record links: the `manual` link type (`source='manual'`) is seeded and
  writable through `POST /record-links/manual` and
  `DELETE /record-links/manual/{link_id}` — any two records of the entity
  catalogue, edit right on both ends, reason and audit per the
  `relations.manual_links` settings; the entity page offers add/delete.
  `GET /record-links/coverage` proves every active register is covered
  (declared `register_links` and/or the manual type), naming any uncovered.
- Structure, message-task and link-trigger proposals (the proposal tables
  #4270 does not cover) are mirrored behind `steering_*` by trigger into
  `steering_submissions`/`steering_decisions`, without copying private
  payloads; status and backfill doors under
  `/steering-committee/proposal-mirror`, switches in
  `steering.proposal_mirror`.
- Recording an absence creates the approval delegation the
  `absence.delegation` settings describe (stand-in map, fixed person or the
  lead; approvals/full/grants scope; regions; notices on creation,
  cancellation and expiry), linked in `absence_delegations`, shown on the
  absence, and expired/backfilled by the hourly `absence_delegation` job.
