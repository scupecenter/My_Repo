# GAP2-11: report a snag from Field mode (2026-12-06)

## Gap
Field mode (contract 0.15.340, migration 0411) lets a site team read its tasks, photograph an existing snag and submit the fix, all queued on the device. What it could not do is the first step of field operations: report a NEW snag from the site. The person had to call the office, which raises it from the site page (SiteSnags). Benchmark field-ops tools (Jira/Monday field apps, ISDP mobile) treat mobile issue reporting as the core flow.

## Design (no migration, no contract change, no permission change)
- The write door already exists: `POST /sites/{id}/snags` (SnagInput: type, stream scope, severity, title, note, optional task). Rights stay with the server; the queue stores only what the person did on purpose, same as the photo/fix queue.
- The report is one queued action of the new outbox kind `snag_create` (payload = SnagInput + site id). It is the first user of the WH-5 `registerFieldSender` door in `lib/fieldSync.ts`. On sync the sender raises the snag with the action id as `Idempotency-Key` (a replay after a lost answer returns the first answer), then uploads the optional photo to the snag it made (`{id}-photo` as the photo key).
- The form (`components/FieldNewSnag.tsx`) is one hand, phone first: type, stream (fixed when the type is bound to one stream, a CW/TE choice otherwise), severity, title, note, optional camera/gallery photo with the same capture-time geo stamp as fix photos. Types and severities are read online and kept on the device (`useKept`, the same cache-hours setting as the task/snag lists), so the form opens without a connection.
- The queued report shows in the Queue tab with its own label (`field.k_snag_create`); after a sent sync the site snag list refetches and the new snag appears.
- Settings-configurable: nothing new to set; it follows the Field mode switch, cache hours, queue size and photo size limits of Settings > Screens > Field mode.

## Tests
- Unit (`pages/field.test.tsx`, Field snag report): queue the report and the automatic sync raises it on the site (the new snag shows in the list); a type bound to one stream fixes the stream and the report cannot be sent without title and severity.
- i18n guards (duplicate keys, EN/AR parity) and eslint pass. E2E: the suite has no Field-mode spec yet (the page is unit-covered through the real outbox, sync and mock API); noted in the PR.

## Data reset
No new table. The outbox lives on the device (IndexedDB per user) and is wiped on sign-out as before.
