# Connect calls: screen share, signed webhook, Egress recording (9995691)

Package 35 completion inside #4267: `screen_share` and `recording` switches
join `calls.features` (both OFF by default, Settings > Connect > Calls,
Arabic/English). The room token carries the `screen_share` publish source
only while the admin enabled it; Web and Connect Mobile render the share
control only then. The signed LiveKit webhook receiver
(`POST /calls/webhook`) verifies the HS256 JWT (sealed server secret,
issuer = configured API key, sha256 body claim, expiry) before any state
is touched, dedupes by LiveKit event id in
`connect_call_webhook_events`, ends the ledger call on `room_finished`,
and emits lifecycle facts through `automation_event_outbox` (IDs only).
Egress recording (`POST /calls/:id/egress`) is starter/organizer only,
idempotent while live, over the pinned-https server API with
retry/backoff; the ledger is `connect_call_egress`. Both tables are
definer-only with FORCE RLS and FKs to `connect_calls`/`users`. The
recording output destination is the LiveKit Egress service's own
configured storage (external prerequisite, like the TURN server); zero
env/installer values are read.
