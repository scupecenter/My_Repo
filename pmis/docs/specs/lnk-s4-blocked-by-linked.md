# LNK-S4: blockedBy shows the linked register records (information only)

Status: built in this PR. One field added to an existing read; no migration, table or key.

## Problem
`GET /tasks/{id}/blocked-by` lists predecessors, closed gates with their conditions, and open snags. The register records of the site that are still being entered or approved were not shown, although a gate or a hand-off often waits on them.

## What changed
`BlockedBy` gains `linked_pending`: the current register records of the task's site, in registers that take part in a declared link (`register_link_pairs()`), in state entry, in_review or in_approval, that the caller may read (the view right and regions of the register, the same test as `record_related`). At most 50, newest change first. Each has register, record, state and title.

It is information only. `blocked` and `items` do not read it: no task becomes blocked or free because of it, and no rule is added. The task drawer shows the list under the note "Information only, not blocking". It also shows when nothing blocks the task but records are pending.

## Not done on purpose
No blocking rule (which register blocks which task is a product decision that has not been made).
