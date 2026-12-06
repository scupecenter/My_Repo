# UX-7 - Live updates (SSE, ids only, row security checked per person)

Status: draft. Contract 0.15.1170, migration 1165 (mirror `db/sql/1164_ui_live_updates.sql`).

`GET /live/stream` (`openLiveStream`): server-sent events that tell a signed-in person that something changed, never what.

## What it does

- Events carry **ids only** (`change` events: record, task, presence). An event is written to a person only when they may read the row (row security checked per person).
- The screens refresh the affected lists and records at once; their normal refresh stays as the fallback.
- `ui.features` section `live {enabled}`, default on, in Settings > Screens > Interface.
- Server side: `live/` module (controller, events service and interceptor, access service), a tx interceptor so events fire after commit, and presence wiring.

## Out of scope

- Sending record content over the stream.
- Presence UI beyond what the existing screens already show.
