# Connect calls: native call UI and Report Center surface

Packages 35 (LiveKit) and 42 (TURN/coturn), point 9, on carrier #4267.

- Native call UI: CallKit on iOS (CXProvider/CXCallController, PushKit
  VoIP wake) and ConnectionService on Android (self-managed phone
  account and Connection), behind the one Capacitor plugin
  `NativeCalls`. The platform-neutral contract and state machine live
  in `apps/connectmobile/src/native-calls.ts`; the web door is
  `apps/web/src/lib/nativeCalls.ts` and reports unsupported on the web,
  so the in-page call UI is unchanged. The wake payload stays IDs only
  (call id + route); the caller name is fetched after auth. Answering
  in the system UI authorizes the LiveKit join, declining/ending
  closes the ledger call through the existing end door, and
  mute/hold/audio-route mirror into the room. Work calls are never
  written to iOS Recents.
- Report Center: two dedicated ready reports in the new Connect group,
  `calls_activity` (LiveKit call ledger: state, surface, duration,
  invitations delivered, recordings) and `turn_delivery` (TURN/coturn
  configuration state, last connection test, invitation delivery by
  state with attempts and dead-letter counts). Both read through the
  one `calls_report_json` definer door (migration 9995692, mirror
  byte-identical); the tables stay definer-only with FORCE RLS and the
  rows carry aggregates only — never a room, token, secret, TURN
  credential or participant name. OpenAPI `source_kind` gains `calls`
  and the report group enum gains `connect`; the web join picker
  excludes the calls reports like the other source reports.
- Relations map and migration reservations updated; db-security cases
  CA-20/CA-21 cover the report door.
