# Connect E2E build plan (adopted design; build gated on the re-seated m1)

Status: **planned, not started** (2026-12-10). The trust-model design (`docs/spec/connect-e2e-trust-model.md`) is adopted with all seven owner decisions settled. **Build starts when the re-seated m1 lands on main** (chain dependency); until then no code is written. Migration numbers are assigned from master at build time, never invented here. Every door ships OFF by default; a thread opts in and never opts back.

## Dependency
- The re-seated m1 milestone must merge to main first. This plan's P0 branches from main after that landing. Nothing here is stacked on unmerged work.

## Phases

**P0 - schema and doors (one migration, mirror files byte-identical).**
- Tables (RLS ENABLE+FORCE, definer-only policy, KEEP in data reset, `pmis_reset_owner` grant, dual REVOKE lines): `e2e_identity_keys` (person, identity public key, created), `e2e_devices` (device id, person, device public key, signed certificate, state active/revoked), `e2e_channel_keys` (thread, version, per-device envelope), `e2e_directory_log` (every directory write, for the swap audit).
- Message rows gain `e2e boolean` + `key_version`; `body` carries ciphertext when set. No existing message path changes behaviour while the door is off.
- Seven content-free doors, each refusing while `connect.features.e2e` is off: `e2e_identity_create`, `e2e_device_register`, `e2e_device_approve`, `e2e_device_revoke`, `e2e_thread_upgrade`, `e2e_key_distribute`, `e2e_directory_json` (the pinned directory read). None touches content.

**P1 - crypto module per platform.**
- Web: WebCrypto + IndexedDB key store. Mobile: platform keystore (follows Connect Mobile's own lane and its unfreeze; the mobile surface adds no auth change, per ADR 0002 item 8). Key generation, storage and envelope sealing happen only on devices.

**P2 - client flows.**
- Device approval (add-by-approval from an existing device), device list + revoke in Settings, key-change warning (warn but allow, audited - decision 5), the thread-upgrade flow showing the explicit degradation list before the one-way upgrade, on-device search index, content-free notifications, recovery-code display at identity creation (decision 1), safety-number comparison in DMs (decision 3), participant-side audited export (decision 4).

**P3 - audits and rotation.**
- Directory-write audit on every key-directory change; channel-key rotation on member removal and device revocation; disabled accounts refused new envelopes; the join audit (no history for joiners - decision 2).

## Explicit non-goals for this build
- E2E call mode (decision 6: later; LiveKit calls ship server-trusted with transport encryption, and the call UI says so).
- Signed web bundle (decision 7: a follow-up spec; the web limitation is recorded honestly in the meantime).
- Mailbox and meeting integrations stay server-trusted by design.

## Verification before any push
- Repo rules: branch from main (post-m1), conflict-marker grep zero, `.github` untouched by the diff, non-force push after a live ls-remote, mirror SQL files byte-identical (`cmp`), migration numbers from master.
- With the door off, every door refuses and no message row carries `e2e`; with it on for a thread, the server stores only ciphertext and every degraded feature on the list shows its degraded copy.
