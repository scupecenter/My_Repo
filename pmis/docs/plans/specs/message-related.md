# A message thread about a record (spec)

Links/relations report, gap 26 (row: "Messages link to people only", design N: nullable `related_kind` + `related_id`, the visibility check of the Linked records panel). Migration 4333, mirror `db/sql/4333_message_related.sql`, contract 0.15.4333.

## What changes

A message thread may be about one record: a **site**, a **task** or a **register record**. The link is optional; a plain thread is unchanged.

- `message_threads` gains `related_kind` (`site` / `task` / `record`) and `related_id`, both null or both set, nothing else accepted.
- The starter picks the record when they write the first message. The composer offers the kinds, the sites (or the sites then the tasks of the chosen site), or the registers and their records with a search.
- The thread list and the thread itself show the record as a chip with its label; in the thread the chip is a link to the record.

## Visibility (never widened)

The starter may only attach a record they may see: the module view right and the region, the same check the Linked records panel uses (SQL `msg_can_see_related`, mirroring `0650_site_linked_records.sql`: `wf_actor_regions(module, 'view')` plus `app_region_read`; sites and tasks are the Sites module, a register record is the module of its register). An unknown or hidden id is one answer, 404; the requester is not told which it was.

Each participant sees the chip only when they may see the record themselves, resolved per reader in the API (`MessagesService.resolveRelated`, the same rule and the same labels and links as the Linked records panel). A participant who may not see it gets `related: null`: they are not told which record the thread is about, not even its id.

## Implementation

- SQL: `msg_can_see_related(text, uuid)` (new, pmis_definer, EXECUTE to pmis_app); `msg_start` replaced with the five-argument shape `msg_start(uuid, text, text, text default null, uuid default null)` (the old three-argument shape dropped so the defaults cannot be misread; existing calls still resolve).
- API: `POST /messages/threads` accepts `related`; the service checks it (404 when unknown or hidden) before `msg_start`. `GET /messages/threads` and `/messages/threads/{id}` answer `related` per reader.
- Web: `Messages.tsx` composer picker and chips, EN + AR; mocks echo the record.
- No new grant, role or permission key. No change to who may message whom.

## Tests

- `apps/api/test/message-related.test.ts`: pure file checks (byte-identical mirror, checks, grants, contract line). The SQL and the API run against a database elsewhere (not run here).
- Web vitest `messagesAnnouncements.test.tsx`: starting a thread about a site carries the record, and the thread shows the chip with its label and link.
