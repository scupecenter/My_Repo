# Connect E2E encryption — plan (2026-12-11)

Audit gap #7 (settings-completeness audit P8): Connect E2E encryption existed nowhere — no code on main or in PRs
#3812–#3814. On main only 1:1 messages exist (plaintext bodies, `messages.service.ts`). This PR builds the E2E layer
from scratch. Migration **9631** (verified free: main max 9611, no open PR uses it). Contract **0.15.9905** reserved
(max seen in open PR titles is 0.15.9904 on PR #3844).

## Opt-in: per conversation, door OFF by default

- The door is the setting `connect.features.e2e`: `{enabled, default_for_new_threads, allow_plain_threads}`, all
  false/true as seeded `{enabled: false, default_for_new_threads: false, allow_plain_threads: true}`. While the door
  is off, every E2E door refuses (403) and no identity, device or encrypted thread can be created.
- Each thread upgrades individually (one-way): a plain thread becomes encrypted when every participant has an identity
  key and an active device; the old plain messages stay readable, new ones are encrypted. A new thread can start
  encrypted when the recipient is ready. `default_for_new_threads` only changes what the composer offers.
- `allow_plain_threads: false` means every new thread must be encrypted.

## Design adopted: PR #3806 (trust model, design only, door OFF by default)

- Identity key: Ed25519 per person (long-term). Device keys: X25519 (envelopes) + Ed25519 (device signature), with an
  identity-signed certificate over (device X25519 SPKI || device Ed25519 SPKI).
- Channel key: AES-256-GCM, versioned per thread. Envelope (v1): an ephemeral X25519 keypair, ECDH with the device
  X25519 public key, HKDF-SHA-256 (info `sham-e2e-envelope-v1`) to an AES-256-GCM wrap key, which wraps the 32-byte
  channel key. A message is AES-256-GCM under the channel key of its version, AAD `<thread id>:<version>`, wire form
  base64url(nonce || ciphertext).
- Rotation: a fresh channel key at the next version (same distribute call), on member removal / device revocation. A new
  member receives the current version only: history before their join stays unreadable.
- Recovery code: 256-bit, shown once; the backup is PBKDF2-SHA-256 (600k iterations) + AES-GCM over the exported
  PKCS#8 of the identity key. The server stores the backup as an opaque blob it cannot read.
- TOFU pinning + key-change warnings: the client pins identity fingerprints in localStorage and verifies device
  certificates; a changed fingerprint or a bad certificate shows a warning, never a silent accept.
- No escrow: there is no way for the server, an admin or a delegate to read an encrypted message. Losing every device
  and the recovery code loses the encrypted messages.

## The server is a relay and a key directory, never a reader

- It stores public keys, certificates and per-device envelopes only. No private key is ever sent to the API, stored, or
  returned: identity creation takes the public key only, the recovery backup is an opaque client-encrypted blob, and
  the directory read returns public keys only. The four tables (`e2e_identity_keys`, `e2e_devices`,
  `e2e_channel_keys`, `e2e_directory_log`) are RLS + FORCE RLS, participant/own-row SELECT, seed-write policy, and
  `pmis_reset_owner` gets SELECT/UPDATE; data reset KEEPs them.
- The plain `msg_reply` refuses an encrypted thread (patched in place, 9611-style), so an encrypted reply goes through
  `/messages/threads/:id/e2e/replies` and a new encrypted thread through `/messages/threads/e2e`.
- The client picks the thread id (a random uuid) so the first message can be encrypted under it: the message AAD is
  `<thread id>:1`, and the id is known only after the thread exists unless the client picks it.
- Previews carry no ciphertext: the list returns an empty `last_message_preview` for encrypted threads. Encrypted
  bubbles never render ciphertext: the clear text comes from this device's keys, or a locked placeholder.
- Plaintext is limited to 5000 characters before encryption (the composer enforces it); ciphertext is up to 32768.
- Devices: the first device (or the first after all are revoked) self-certifies; later devices stay pending until an
  active device approves them. Approving and revoking are idempotent where the state already holds.
- Errors: door validation failures raise `check_violation` (23514 → 422 `validation_failed`); authorization failures
  raise `insufficient_privilege` (42501 → 403 `action_forbidden`).

## Files

- Migration `202701021454_connect_e2e` (prisma + `db/sql` mirror, byte-identical) + Prisma models (`E2eIdentityKey`,
  `E2eDevice`, `E2eChannelKey`, `E2eDirectoryLog`; `message_threads.e2e`, `messages.e2e`, `messages.key_version`).
- API: `e2e-encryption.service.ts`, `e2e-encryption.controller.ts`, `e2e-settings.controller.ts`; `messages.service.ts`
  (DTOs carry `e2e`/`key_version`; previews empty for encrypted threads); `app.module.ts` registration;
  `test/msg-e2e.test.ts`.
- Web: `lib/e2eCrypto.ts` + `lib/e2eCrypto.test.ts` (WebCrypto, no new dependency), `api/e2e.ts` (local types +
  react-query hooks), `pages/settings/ConnectE2eSettings.tsx` + test, `pages/Messages.tsx` (badge, upgrade, rotate,
  encrypted bubbles, encrypted start), `pages/settings/Settings.tsx` (the `connect` tab with the `e2e` section only),
  `settingsWhereUsed.ts`, `i18n/en.json` + `ar.json` (`e2e` + `eset`, parity checked), `mocks/handlers.org.ts` +
  `handlers.settings.ts`, `mocks/realApi.ts`.
- Security: `tests/db-security/cases/G7_e2e.sql` (G6 is taken by #3102) + README row.
- Docs: this plan + `docs/changelog-fragments/2026-12-11-connect-e2e.md` + KEEP rows in `docs/ops/data-reset.md`.

## What was deliberately NOT built (no duplication of #3812–#3814)

- No reactions / search / pins / channels / meetings pages: those are #3812–#3814. This PR adds only the `connect` tab
  shell with the `e2e` section; the tab merges with theirs at the merge agent.
- No notifications feature: notifications are one separate centralized unit, not part of Connect. E2E notifications
  stay content-free per the spec.
- No openapi.yaml / schema.d.ts regeneration: openapi.yaml is 2.78 MB and exceeds the 1 MB contents cap of the
  GitHub helper, so it cannot be hand-edited here; held PR #3817 normalizes the contract. The exact OpenAPI block for
  the regen is below. Web types are local in `api/e2e.ts` until then.

## OpenAPI for the 0.15.9905 regen (contract tag `messages` unless noted, tag `settings` for the settings door)

```yaml
/settings/connect-e2e:
  get:
    tags: [settings]
    summary: Read the Connect E2E door
    responses:
      '200':
        description: The door state and who last changed it
        content:
          application/json:
            schema:
              type: object
              properties:
                enabled: { type: boolean }
                default_for_new_threads: { type: boolean }
                allow_plain_threads: { type: boolean }
                version: { type: integer }
                updated_at: { type: string, format: date-time, nullable: true }
                updated_by: { $ref: '#/components/schemas/UserRef', nullable: true }
                can_edit: { type: boolean }
  put:
    tags: [settings]
    summary: Change the Connect E2E door (System Admin, reason, If-Match)
    parameters:
      - $ref: '#/components/parameters/IfMatch'
    requestBody:
      required: true
      content:
        application/json:
          schema:
            type: object
            required: [reason, value]
            properties:
              reason: { type: string, minLength: 3, maxLength: 1000 }
              value:
                type: object
                properties:
                  enabled: { type: boolean }
                  default_for_new_threads: { type: boolean }
                  allow_plain_threads: { type: boolean }
    responses:
      '200': { description: The new door state, content: { application/json: { schema: { $ref: '#/components/schemas/E2eSettingsState' } } } }
      '412': { $ref: '#/components/responses/PreconditionFailed' }
      '428': { $ref: '#/components/responses/PreconditionRequired' }
/messages/e2e/identity:
  get:
    tags: [messages]
    summary: My identity key (public), its fingerprint, and whether a recovery backup exists
    responses:
      '200':
        description: The identity state
        content:
          application/json:
            schema:
              type: object
              properties:
                has_identity: { type: boolean }
                identity_public_key: { type: string, nullable: true }
                identity_fingerprint: { type: string, nullable: true }
                has_recovery_backup: { type: boolean }
                created_at: { type: string, format: date-time, nullable: true }
  post:
    tags: [messages]
    summary: Create my identity key (public key only; the private key never leaves the device)
    requestBody:
      required: true
      content:
        application/json:
          schema:
            type: object
            required: [identity_public_key]
            additionalProperties: false
            properties:
              identity_public_key: { type: string, pattern: '^[A-Za-z0-9_-]{40,512}={0,2}$' }
    responses:
      '201': { description: The identity state }
      '403': { description: The door is off }
      '422': { description: The identity key is already set to a different key }
/messages/e2e/identity/backup:
  post:
    tags: [messages]
    summary: Save my recovery backup (an opaque client-encrypted blob the server cannot read)
    requestBody:
      required: true
      content:
        application/json:
          schema:
            type: object
            required: [recovery_backup]
            additionalProperties: false
            properties:
              recovery_backup: { type: string, pattern: '^[A-Za-z0-9_-]{1,4096}={0,2}$' }
    responses:
      '200': { description: '{ saved: true }' }
/messages/e2e/devices:
  get:
    tags: [messages]
    summary: My devices (fingerprints and states; the keys themselves live in the directory read)
    responses:
      '200':
        description: My devices, oldest first
        content:
          application/json:
            schema:
              type: array
              items:
                type: object
                properties:
                  id: { type: string, format: uuid }
                  fingerprint: { type: string, pattern: '^[0-9a-f]{16}$' }
                  state: { type: string, enum: [pending, active, revoked] }
                  created_at: { type: string, format: date-time }
                  approved_at: { type: string, format: date-time, nullable: true }
                  revoked_at: { type: string, format: date-time, nullable: true }
  post:
    tags: [messages]
    summary: Register this device (the first device self-certifies; later ones wait for approval)
    requestBody:
      required: true
      content:
        application/json:
          schema:
            type: object
            required: [device_public_key, device_signing_public_key, certificate]
            additionalProperties: false
            properties:
              device_public_key: { type: string, pattern: '^[A-Za-z0-9_-]{40,512}={0,2}$' }
              device_signing_public_key: { type: string, pattern: '^[A-Za-z0-9_-]{40,512}={0,2}$' }
              certificate: { type: string, pattern: '^[A-Za-z0-9_-]{40,1024}={0,2}$' }
    responses:
      '201': { description: '{ id } of the registered device' }
/messages/e2e/devices/{id}/approve:
  post:
    tags: [messages]
    summary: Approve a pending device (an active device of mine must exist)
    responses:
      '200': { description: '{ approved: true }' }
/messages/e2e/devices/{id}/revoke:
  post:
    tags: [messages]
    summary: Revoke one of my devices (a rotation follows on every thread it could read)
    responses:
      '200': { description: '{ revoked: true }' }
/messages/e2e/directory:
  get:
    tags: [messages]
    summary: The pinned directory for people I share a thread with (identity + active devices)
    parameters:
      - name: user_ids
        in: query
        required: true
        schema: { type: string, description: 'Comma-separated user ids, 1 to 50' }
    responses:
      '200':
        description: The directory entries (people without an identity are absent)
        content:
          application/json:
            schema:
              type: object
              properties:
                users:
                  type: array
                  items:
                    type: object
                    properties:
                      user_id: { type: string, format: uuid }
                      identity_public_key: { type: string }
                      identity_fingerprint: { type: string }
                      devices:
                        type: array
                        items:
                          type: object
                          properties:
                            id: { type: string, format: uuid }
                            device_public_key: { type: string }
                            device_signing_public_key: { type: string }
                            certificate: { type: string }
                            state: { type: string, enum: [pending, active, revoked] }
                            created_at: { type: string, format: date-time }
/messages/threads/e2e:
  post:
    tags: [messages]
    summary: Start an encrypted thread (the client picks the thread id so the first message can be encrypted under it)
    requestBody:
      required: true
      content:
        application/json:
          schema:
            type: object
            required: [thread_id, to_user_id, subject, ciphertext, key_version, envelopes]
            additionalProperties: false
            properties:
              thread_id: { type: string, format: uuid }
              to_user_id: { type: string, format: uuid }
              subject: { type: string, minLength: 1, maxLength: 200 }
              ciphertext: { type: string, pattern: '^[A-Za-z0-9_-]{1,32768}={0,2}$' }
              key_version: { type: integer, enum: [1] }
              envelopes: { $ref: '#/components/schemas/E2eEnvelopes' }
    responses:
      '201': { description: The new thread, e2e true, the original carrying the ciphertext }
      '403': { description: The door is off, or the recipient is not someone I may message }
/messages/threads/{id}/e2e/upgrade:
  post:
    tags: [messages]
    summary: Upgrade a plain thread to encrypted (one-way; every participant needs an identity and an active device)
    responses:
      '200': { description: The thread, e2e true }
/messages/threads/{id}/e2e/keys:
  get:
    tags: [messages]
    summary: The channel key versions of a thread (envelopes only; the keys stay on the devices)
    responses:
      '200':
        description: Versions newest first
        content:
          application/json:
            schema:
              type: object
              properties:
                versions:
                  type: array
                  items:
                    type: object
                    properties:
                      version: { type: integer }
                      envelopes: { $ref: '#/components/schemas/E2eEnvelopes' }
                      created_at: { type: string, format: date-time }
  post:
    tags: [messages]
    summary: Distribute a channel key version (a rotation is a fresh key at the next version)
    requestBody:
      required: true
      content:
        application/json:
          schema:
            type: object
            required: [version, envelopes]
            additionalProperties: false
            properties:
              version: { type: integer, minimum: 1 }
              envelopes: { $ref: '#/components/schemas/E2eEnvelopes' }
    responses:
      '200': { description: '{ version }' }
      '422': { description: The version is not the next one, or the envelopes do not cover exactly the active devices }
/messages/threads/{id}/e2e/replies:
  post:
    tags: [messages]
    summary: Send an encrypted reply under a channel-key version the thread already has
    requestBody:
      required: true
      content:
        application/json:
          schema:
            type: object
            required: [ciphertext, key_version]
            additionalProperties: false
            properties:
              ciphertext: { type: string, pattern: '^[A-Za-z0-9_-]{1,32768}={0,2}$' }
              key_version: { type: integer, minimum: 1 }
    responses:
      '201': { description: The thread with the new reply }
      '422': { description: The thread is not encrypted, or the key version is unknown }
```

Schemas to add under `#/components/schemas`:

```yaml
E2eSettingsState:
  type: object
  properties:
    enabled: { type: boolean }
    default_for_new_threads: { type: boolean }
    allow_plain_threads: { type: boolean }
    version: { type: integer }
    updated_at: { type: string, format: date-time, nullable: true }
    updated_by: { $ref: '#/components/schemas/UserRef', nullable: true }
    can_edit: { type: boolean }
E2eEnvelopes:
  type: object
  description: One envelope per active device id, at most 200
  additionalProperties:
    type: object
    required: [epk, nonce, wrapped]
    additionalProperties: false
    properties:
      epk: { type: string, pattern: '^[A-Za-z0-9_-]{40,128}={0,2}$' }
      nonce: { type: string, pattern: '^[A-Za-z0-9_-]{16,32}={0,2}$' }
      wrapped: { type: string, pattern: '^[A-Za-z0-9_-]{40,128}={0,2}$' }
```

And `MessageThread` gains `e2e: { type: boolean }`, `MessageThreadSummary` gains `e2e: { type: boolean }`,
`MessageItem` gains `e2e: { type: boolean }` and `key_version: { type: integer, nullable: true }`.

## Degradation list (what is weaker, by design or by gap)

- Browsers without Ed25519/X25519 in WebCrypto cannot do E2E at all: the UI refuses instead of falling back to
  something weaker. (Safari support for the X25519/Ed25519 WebCrypto algorithms is recent; older browsers report
  unsupported.)
- A device that never registered cannot read anything, including messages sent before it existed.
- A member added after a message was sent cannot read it (they receive only the current key version).
- The server sees who messages whom, when, and how much — metadata is not hidden. Previews are empty, but the thread
  list still shows the subject, the participants and the time.
- The recovery code is the only way back: lose every device and the code, and the encrypted messages are gone.
- The MSW directory handler carries state only (empty key material); the real directory is covered by the API test.
- The web settings test does not click through identity creation (IndexedDB is not set up in the web test env); the
  crypto round-trip and the server flow are covered by `e2eCrypto.test.ts` and `msg-e2e.test.ts`.

## Follow-ups (owed, not blockers)

- CI green on the head + re-audit on the final head.
- openapi.yaml + web `schema.d.ts` regen (0.15.9905, block above) — held PR #3817 normalizes the contract; the web
  types are local in `api/e2e.ts` until then.
- Merge with the #3812–#3814 `connect` tabs (their sections + this `e2e` section) at the merge agent.
