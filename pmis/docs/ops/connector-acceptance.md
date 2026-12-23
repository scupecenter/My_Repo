# Connector acceptance: Cold Start, Live Test Connection, Round-Trip

Every connector is activation-only: customer IT supplies the data/key, an
admin enters it on the Settings screen, the secret is sealed and never
shown, Test Connection runs the provider protocol, and activation needs
no server environment edit and no code. This runbook proves that for all
29 connectors after merge, with recorded evidence and a fail-closed
verdict. The registry and verdict live in
`apps/api/src/integrations/framework/connector-acceptance.ts`; the runner
is `tools/acceptance/connector-acceptance.mjs`.

## The three phases (per connector, in order)

1. **Cold Start** — from a fresh install with the connector OFF, enter the
   IT-supplied data on its Settings screen (the registry names the screen
   and the data per connector). The secret saves sealed and is never
   shown again. Record it:
   `node pmis/tools/acceptance/connector-acceptance.mjs --record ext_jira:cold_start:ok --detail "Provider URL/token/project entered on Settings, secret sealed"`
2. **Live Test Connection** — run the recorded test endpoints the screens
   call, against the real provider with the stored credential:
   `node pmis/tools/acceptance/connector-acceptance.mjs --base https://host --live-test`
   The admin signs in interactively (password, 2FA/step-up when asked);
   nothing is stored. Connectors without a scripted endpoint print the
   screen action to perform, then `--record key:live_test:ok`.
3. **Round-Trip** — one real operation out and its result read back, then
   cleanup (test message delivered and confirmed, calendar event synced
   both ways with tombstone, envelope sent and callback received, ...).
   Safe scripted actions run only after per-action confirmation:
   `node pmis/tools/acceptance/connector-acceptance.mjs --base https://host --round-trip`
   The rest are screen actions attested with `--record key:round_trip:ok`.

## Verdict (fail-closed)

`node pmis/tools/acceptance/connector-acceptance.mjs --verdict` reads
`acceptance-evidence.json` (override with `--evidence`). A connector is
accepted only when the latest evidence for each phase is a pass, the
passes are in phase order, and none is older than 30 days. Missing,
failed, out-of-order, stale, or unknown-connector evidence blocks
acceptance, names every blocker, and exits non-zero. There is no partial
pass and no silent skip: a connector IT has not supplied data for stays
BLOCKED until its three phases pass.

## What remains conditional

- Customer IT data per connector (provider accounts, keys, OAuth apps,
  sender ids, monitor URL and its alert rule) — entered on the screen at
  activation; until then that connector is correctly NOT ACCEPTED.
- The external monitor's own alert rule (silence beyond interval + grace)
  is configured at the monitor; the round-trip phase proves it fires.
- Backup restore drills are proved separately by the weekly restore
  tests and the monthly drill (RUNBOOK 8.7a), not by this framework.
