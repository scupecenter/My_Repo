# Connect E2E trust model (spec-first; nothing built, door OFF by default)

Status: **adopted** (2026-12-10): the owner approved the design and settled all seven owner questions with the recommended defaults (recorded below). Build plan: `docs/plans/connect-e2e-build-plan.md`; build starts when the re-seated m1 lands on main (chain dependency). Connect is the internal communication hub (chat: channels, DMs and groups with text, voice notes and attachments; presence; company-mailbox integration and Zoom-type meetings as server-side integrations; LiveKit voice/video calls with screen share and recording) on the Connect web top bar and Connect Mobile (web + iOS + Android). The system today is server-side: the database holds message content and every feature (search, mentions, previews, moderation, retention) reads it. **E2E changes the trust model**: with it on, the server stores ciphertext it cannot read, and every content-reading feature degrades explicitly. This file records the design shape, the trust boundaries and the degradation list. The door is OFF by default; a thread opts in and never opts back. Stacked on the messaging base (0010/0011), the MSG-1 stack (8056/8057/2893), and the LiveKit adoption (2026-12-09).

## What E2E covers, and what it does not
- **Covered: chat content.** Text messages, voice notes and attachments in a thread marked E2E, on every surface (web, iOS, Android). The server stores envelopes and ciphertext only.
- **Not covered: the integrations.** The company mailbox lives on the company's mail server and Zoom-type meetings on the meeting provider: their content already left the building, so E2E there is meaningless. Those stay server-side features under the existing settings doors, and this file says so in their UI copy.
- **Calls (LiveKit) stay server-trusted in this design.** Tracks are encrypted in transport; recording and screen-share archives need server-side plaintext, which end-to-end track encryption (LiveKit E2EE) forbids. An E2E call mode without recording is decision 6 (settled: later), not part of this build.

## The trust model
**The server is a relay and a directory, never a reader.** It authenticates users (the existing session), stores and delivers ciphertext, holds the public-key directory, enforces retention on ciphertext rows, audits *events* (never content), and pushes content-free notifications. It cannot read, search, preview, moderate or restore message content. Trust boundaries, stated once and kept in the UI copy:
1. **In the server's trust zone:** identity and membership (who exists, who is in which thread), timing and sizes (metadata), delivery and offline mailboxing, retention of ciphertext, device inventory, event audit.
2. **Outside the server's trust zone:** message text, voice notes, attachment bytes and names, and any derived content (search index, previews, mention text).
3. **Known limit, recorded honestly:** the *web* client is served by the server, so a fully malicious server could serve a poisoned web build that leaks keys. This is inherent to browser E2E; the mobile apps are pinned builds and do not carry this limit. Mitigations (decision 7, settled: a signed-bundle follow-up spec later) are separate from this design.

## Keys and devices
1. **Identity key per person** (Ed25519, long-term), created on the first E2E device. It never leaves the user's devices unencrypted.
2. **Device key per device** (X25519 for envelopes + Ed25519 device signature), generated on the device. The identity key signs a short device certificate; other clients check the chain device → identity. A person sees their device list in Settings and revokes any of them.
3. **Adding a device needs an existing device** (approval prompt: the new device shows a code, an existing device confirms and signs it). First-ever device self-certifies. A stolen-device revocation comes from any remaining device and takes effect at the next envelope fetch.
4. **Channel key per thread** (AES-256-GCM, versioned). The creator's device generates it; membership is distributed as per-device envelopes (NaCl-style box to each device key). A removed member or revoked device rotates the key (new version); old ciphertext stays under its version. A new member receives the **current** version only: history before their join stays unreadable (decision 2, settled: no history for joiners).
5. **Message envelope:** one ciphertext per message (the channel key), plus per-device key envelopes only when the channel key is (re)distributed. Voice notes and attachments get their own random file key (AES-256-GCM), the file key rides inside the message envelope, the storage chain keeps ciphertext bytes; the name is encrypted with the content.
6. **Primitives:** Ed25519/X25519, AES-256-GCM, HKDF, NaCl-box-compatible envelopes; WebCrypto on web, the platform keystore on mobile. No novel constructions, no server-held plaintext keys anywhere in the design.

## Verification and key change
- Public keys live in the server directory. Clients pin each person's identity key on first use (TOFU); a changed identity key shows a warning in the thread ("this person's key changed") until confirmed. Safety-number comparison between two people in DMs (decision 3, settled: yes for DMs, later for groups).
- The server **can** lie about the directory (it is in the trust zone for availability, not content): a swapped key lets the server sit in the middle of *future* messages of that pair. The key-change warning is the detection; the audit trail records every directory write so a swap is visible after the fact.

## Lifecycle and recovery
- **Lost device:** revoke from another device; channel keys rotate; the device's undecrypted backlog is dead weight.
- **Lost all devices:** history is unrecoverable by design — the server holds only ciphertext. Recovery code (decision 1, settled: yes): a 256-bit code shown once at identity creation encrypts an identity backup; without it, a fresh identity starts empty.
- **Leaving a thread / account disabled:** the next channel-key rotation excludes them; the server refuses new envelopes to disabled accounts. No content escrow: compliance export is a client-side export by a participant, recorded as audit, never a server backdoor (decision 4, settled: participant-side export only).

## What degrades in an E2E thread (explicit list, shown in the UI before a thread upgrades)
Server-side search does not see E2E content (search runs on a device-local index instead); mention autocomplete works, mention *notification text* carries no content; link previews are generated on the sender's device or not at all; server-side moderation, profanity or DLP scanning does not apply; retention deletes ciphertext rows on schedule (content already unreadable); message reporting hands the reporter's own decrypted copy to the moderator flow; resend/delete edit the ciphertext row as today (delete is a tombstone); read receipts and typing indicators stay metadata and work unchanged; presence is metadata and is unchanged.

## Rollout and doors
- One guarded section `connect.features.e2e` (no new setting key): `{enabled: false, default_for_new_threads: false, allow_plain_threads: true}` through the full settings door (edit right, all regions, reason, step-up, If-Match, audit).
- A thread upgrades to E2E from its settings by any participant while `enabled`; **upgrade is one-way**. A plain thread stays plain while `allow_plain_threads`. `default_for_new_threads` only preselects the upgrade prompt.
- Event audit (no content): e2e on per thread, device added/approved/revoked, key rotations, directory writes, recovery-code use, exports.
- Notifications for E2E threads carry kind and thread id only; the client fetches and decrypts.

## How it would be built (adopted; build gated on the re-seated m1)
- Tables (RLS door tables, KEEP in data reset, pmis_reset_owner grant): `e2e_identity_keys` (person, identity public key, created), `e2e_devices` (device id, person, device public key, signed certificate, state active/revoked), `e2e_channel_keys` (thread, version, per-device envelope), `e2e_directory_log` (every directory write, for the swap audit). Message rows gain `e2e boolean` + `key_version`; `body` carries ciphertext when set.
- Doors: `e2e_identity_create`, `e2e_device_register`, `e2e_device_approve`, `e2e_device_revoke`, `e2e_thread_upgrade`, `e2e_key_distribute` (writes per-device envelopes), `e2e_directory_json` (the pinned directory read). All refuse while the door is off; none touches content.
- Client: a crypto module per platform (web: WebCrypto + IndexedDB key store; mobile: platform keystore), the device-approval flow, the key-change warning, the on-device search index, and the degraded-feature copy.
- The mobile surfaces follow Connect Mobile's own auth (ADR 0002 item 8); this design adds no auth change.

## Owner decisions (settled 2026-12-10, all per the recommended defaults)
The owner approved this design on 2026-12-10 and answered every question with its recommendation. These are settled; the code follows them.
1. Recovery code at identity creation: **yes** — shown once, never stored server-side (without it, losing every device loses history).
2. New members see history: **no** — the current key version only (forward secrecy; the join is audited).
3. Safety-number comparison UI between two people: **yes for DMs**, later for groups.
4. Compliance export path: **participant-side export only**, audited; no server escrow, ever.
5. Key-change warning blocks sending until confirmed: **warn but allow** (availability), with the audit row.
6. E2E call mode (LiveKit E2EE, no recording): **later owner decision**; calls ship server-trusted with transport encryption meanwhile, and the call UI says so.
7. Web-build integrity for E2E: **E2E ships on mobile + web** with the honest limitation recorded; a signed bundle is a follow-up spec.

## As built
Nothing. Design only; the door is OFF and no table, key or client code exists yet.
