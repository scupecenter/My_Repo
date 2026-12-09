# Calls in Connect over LiveKit

Owner-approved 2026-12-10 (00:54 WebRTC inside Connect over LiveKit, built over the M-stack in merge order; 00:56 the same calls inside the SiteConnect phone surface, a stacked second PR). This PR is the Connect surface, stacked on M3 (migration 8059); the SiteConnect surface follows on the siteconnect line.

## What it is

Migration `8064_connect_calls`, contract 0.15.8064. A call is a voice, video or group call inside an existing Connect conversation: a 1:1 thread, a channel or a meeting. While the switch `calls.features` is off (the default), no call can be started or joined and no call button shows. Per-surface switches: video, direct, channels, meetings.

- **One live call per conversation:** `POST /calls` starts or returns the live call (a partial unique index enforces it); `GET /calls/live?kind&ref_id` reads it for the header buttons.
- **Rooms and tokens:** the ledger keeps the call; the room name derives from the call id. `POST /calls/{id}/token` proves membership through the `call_join` door (audited), then the service reads the server configuration through the signed job `calls_token`, decrypts the secret in memory and mints the LiveKit access token in-process (HS256 JWT, video grant `roomJoin`, 15 minutes, `node:crypto` only - no new API dependency).
- **End:** the starter ends the call; on a meeting the organizer may too. The ledger is append-minded: ended calls stay as history.
- **The web:** a call button in the thread header and on the meeting detail, and the call page `/connect/calls/:id` on `livekit-client` (microphone and camera toggles, remote tracks, leave, end).

## Doors and security

Tables `connect_calls` and `connect_calls_config` are definer-only (RLS enable + force, the only policies are the seeding bypass; `data_reset_plan()` patched KEEP in place, `pmis_reset_owner` granted, dual REVOKE in `app_grants.sql`). Doors: `call_start`, `call_join`, `call_end`, `call_state`, `call_live_for`, `call_is_visible` (membership of the conversation only - an outsider reads not_found, never a marker); setting doors `calls_features`, `calls_open`, `calls_features_state`, `admin_set_calls_features` (reason + step-up + If-Match, audited `calls_features_update`); configuration doors `calls_config_json` (admin-only; `has_secret`, never the secret), `admin_set_calls_config` (audited `calls_config_update`) and `calls_config_for_token` (the signed job `calls_token` alone). The secret follows the 4296 envelope (AES-256-GCM through the shared helpers, AAD `calls:server`).

Every start, join and end writes an audit row (`call_start`, `call_join`, `call_end`).

## Settings

Settings > Connect > Calls: master switch, video, the three surfaces, and the call server configuration (url, API key, secret write-only with a clear option). Empty fields keep their values.

## Decisions taken in the build (no approval needed)

- The token is minted in the API with `node:crypto` HMAC-SHA256 in the LiveKit access-token shape: no new server-side dependency (the web dependency `livekit-client` is owner-approved).
- The room token lives 15 minutes; a live call stays live when the token lapses (a re-join mints a fresh one).
- The ledger keeps ended calls for history; reset keeps them (communication, kept like messages).
