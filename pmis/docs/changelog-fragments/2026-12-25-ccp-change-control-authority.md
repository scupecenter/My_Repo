# CCP change-control authority loop (999695)

- Authority matrix (`change` row) + approvals L2 cap evaluated at submit and
  approve; inside L2 the CCB decides, outside it a steering submission linked
  to the change record and its existing baseline must approve first.
- CCB chair/member membership required to decide/enforce; save status bypass
  closed; gate enforcement bound to the change's project, gate and latest
  decision; What-If governance links must belong to the scenario project/site.
- Change Approved emits one deduped Outbox event and opens one baseline draft
  linked by `change_id` (cost/EVM/schedule/risk in the payload). The draft is
  never approved automatically and the approved baseline is never superseded
  automatically; final baseline approval stays human (`can_execute=false`).
- AI record reader now also requires the owning unit's view right.
- Dead register links from 1155 deleted; NCR links built on `quality`/`ncr`.
